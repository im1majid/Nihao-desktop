import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useRef, useState } from "react";
import ReaderControls from "../components/ReaderControls";
import { api, getPageUrl } from "../lib/tauri";
import { useAppStore } from "../store/useAppStore";
import type { FitMode } from "../types/manga";

const PAGED_FIT: Record<FitMode, string> = {
  width: "w-full h-auto",
  height: "h-full w-auto max-w-full object-contain",
  original: "max-w-none",
};
const WEBTOON_FIT: Record<FitMode, string> = {
  width: "w-full",
  height: "mx-auto max-h-screen w-auto",
  original: "mx-auto max-w-none",
};

const BACKGROUND: Record<string, string> = {
  white: "bg-white",
  gray: "bg-[#202125]",
  black: "bg-black",
};

function WebtoonPage({ index, src, fit, padding }: { index: number; src: string; fit: FitMode; padding: number }) {
  const [loaded, setLoaded] = useState(false);
  return (
    <div data-page={index} className={loaded ? "" : "min-h-[60vh]"} style={{ paddingInline: `${padding}%` }}>
      <img
        src={src}
        loading="lazy"
        decoding="async"
        draggable={false}
        onLoad={() => setLoaded(true)}
        className={`block ${WEBTOON_FIT[fit]}`}
        alt=""
      />
    </div>
  );
}

function Reader() {
  const reader = useAppStore((s) => s.reader);
  const incognitoMode = useAppStore((s) => s.incognitoMode);
  const mangaId = useAppStore((s) => s.detail?.manga.id ?? null);
  const { readerBackground, showPageNumber, readerFullscreen, webtoonSidePadding, onChapterFinished, themeMode } = useAppStore();
  const title = useAppStore((s) => s.detail?.manga.title ?? "");
  const { setPage, closeReader, openAdjacentChapter, setReaderMode, setReaderFit } = useAppStore();
  if (!reader) return null;
  const { chapter, pages, page, mode, fit } = reader;
  const total = pages.length;

  const [hud, setHud] = useState(true);
  const box = useRef<HTMLDivElement>(null);

  // ---- progress auto-save (debounced) ----
  const pageRef = useRef(page);
  pageRef.current = page;
  const savedRef = useRef(-1);
  const startedAt = useRef(Date.now());
  const save = useCallback(async () => {
    if (savedRef.current === pageRef.current) return;
    savedRef.current = pageRef.current;
    const secs = Math.round((Date.now() - startedAt.current) / 1000);
    startedAt.current = Date.now();
    try {
      const finished = await api.updateProgress(chapter.id, pageRef.current, secs, incognitoMode);
      if (finished && mangaId !== null) onChapterFinished(mangaId);
    } catch {
      /* progress is best-effort */
    }
  }, [chapter.id, incognitoMode, mangaId, onChapterFinished]);

  useEffect(() => {
    const id = setTimeout(() => void save(), 600);
    return () => clearTimeout(id);
  }, [page, save]);
  useEffect(() => () => void save(), [save]);

  // ---- navigation ----
  const goTo = useCallback(
    (i: number) => {
      const target = Math.max(0, Math.min(total - 1, i));
      setPage(target);
      if (mode === "webtoon") {
        box.current?.querySelector(`[data-page="${target}"]`)?.scrollIntoView({ block: "start" });
      }
    },
    [mode, total, setPage],
  );
  const next = useCallback(() => (page < total - 1 ? goTo(page + 1) : void openAdjacentChapter(1)), [page, total, goTo, openAdjacentChapter]);
  const prev = useCallback(() => (page > 0 ? goTo(page - 1) : void openAdjacentChapter(-1)), [page, goTo, openAdjacentChapter]);

  const exit = useCallback(async () => {
    await save();
    await closeReader();
  }, [save, closeReader]);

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

  // Settings → Reader → Fullscreen.
  useEffect(() => {
    if (!readerFullscreen) return;
    void getCurrentWindow()
      .setFullscreen(true)
      .catch(() => {});
    return () => {
      void getCurrentWindow()
        .setFullscreen(false)
        .catch(() => {});
    };
  }, [readerFullscreen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const scroll = (dy: number) => box.current?.scrollBy({ top: dy });
      const handled = (fn: () => void) => {
        e.preventDefault();
        fn();
      };
      switch (e.key) {
        case "ArrowRight":
          return handled(mode === "rtl" ? prev : next);
        case "ArrowLeft":
          return handled(mode === "rtl" ? next : prev);
        case "ArrowDown":
          return handled(() => scroll(140));
        case "ArrowUp":
          return handled(() => scroll(-140));
        case " ":
          return handled(() => {
            if (mode === "webtoon") scroll((e.shiftKey ? -0.85 : 0.85) * (box.current?.clientHeight ?? 600));
            else (e.shiftKey ? prev : next)();
          });
        case "f":
        case "F":
          return handled(() => void toggleFullscreen());
        case "h":
        case "H":
          return handled(() => setHud((v) => !v));
        case "Escape":
          return handled(() => {
            void toggleFullscreen(true).then((wasFullscreen) => {
              if (!wasFullscreen) void exit();
            });
          });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, next, prev, exit, toggleFullscreen]);

  // ---- webtoon: track visible page; restore position when entering ----
  useEffect(() => {
    if (mode !== "webtoon") return;
    const root = box.current;
    if (!root) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setPage(Number((e.target as HTMLElement).dataset.page));
      },
      { root, rootMargin: "-50% 0px -50% 0px" },
    );
    root.querySelectorAll("[data-page]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [mode, total, setPage]);

  useEffect(() => {
    if (mode !== "webtoon") return;
    const id = requestAnimationFrame(() =>
      box.current?.querySelector(`[data-page="${pageRef.current}"]`)?.scrollIntoView({ block: "start" }),
    );
    return () => cancelAnimationFrame(id);
  }, [mode]);

  // ---- paged: reset scroll and warm the decoder for the next pages ----
  useEffect(() => {
    if (mode === "webtoon") return;
    box.current?.scrollTo(0, 0);
    for (const i of [page + 1, page + 2]) {
      if (i < total) {
        const img = new Image();
        img.src = getPageUrl(chapter.id, i);
      }
    }
  }, [mode, page, total, chapter.id]);

  const onClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (mode === "webtoon") return setHud((v) => !v);
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    // Physical left/right thirds; the centre toggles the HUD.
    if (x < 1 / 3) (mode === "rtl" ? next : prev)();
    else if (x > 2 / 3) (mode === "rtl" ? prev : next)();
    else setHud((v) => !v);
  };

  const bg =
    readerBackground === "automatic"
      ? themeMode === "light" ? BACKGROUND.white : BACKGROUND.black
      : BACKGROUND[readerBackground];

  return (
    <div className={`relative h-full w-full ${bg}`} dir="ltr">
      <div ref={box} onClick={onClick} className={`h-full overflow-auto ${mode === "webtoon" ? "" : "flex"}`}>
        {mode === "webtoon" ? (
          pages.map((p) => (
            <WebtoonPage key={p.index} index={p.index} src={getPageUrl(chapter.id, p.index)} fit={fit} padding={webtoonSidePadding} />
          ))
        ) : (
          <img
            key={page}
            src={getPageUrl(chapter.id, page)}
            draggable={false}
            alt=""
            className={`m-auto block shrink-0 ${PAGED_FIT[fit]}`}
          />
        )}
      </div>
      {showPageNumber && !hud && (
        <div className="pointer-events-none absolute bottom-2 start-1/2 -translate-x-1/2 rounded-md bg-black/60 px-2 py-0.5 text-xs text-white [text-shadow:0_0_2px_black]">
          {page + 1} / {total}
        </div>
      )}
      <ReaderControls
        visible={hud}
        title={title}
        chapterName={chapter.name}
        page={page}
        total={total}
        mode={mode}
        fit={fit}
        onSeek={goTo}
        onMode={setReaderMode}
        onFit={setReaderFit}
        onBack={() => void exit()}
        onFullscreen={() => void toggleFullscreen()}
        onPrevChapter={() => void openAdjacentChapter(-1)}
        onNextChapter={() => void openAdjacentChapter(1)}
      />
    </div>
  );
}

export default function ReaderPage() {
  const reader = useAppStore((s) => s.reader);
  // Re-mount per chapter so scroll/HUD/progress state resets cleanly.
  return reader ? <Reader key={reader.chapter.id} /> : null;
}
