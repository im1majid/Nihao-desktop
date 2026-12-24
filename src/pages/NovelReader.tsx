// The reader for novel chapters: one scrolling column of text. The position is saved as a
// percentage of the chapter, so it survives changes of font and window size.
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  AlignJustify,
  AppWindow,
  ArrowLeft,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Globe,
  Loader2,
  Minus,
  PanelLeftClose,
  Plus,
  RotateCw,
  Type,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { localizeError } from "../lib/errors";
import { cleanChapter, loadChapterText, type CleanChapter } from "../lib/novel";
import { dockToMain, notifyMain } from "../lib/readerWindow";
import { api } from "../lib/tauri";
import { NOVEL_FONTS, NOVEL_THEMES, type NovelFont, type NovelTheme } from "../reader/novelSettings";
import { useAppStore, useM, useT } from "../store/useAppStore";

const LAST = 100;
/** Preload the next chapter from here on. */
const PRELOAD_AT = 60;

function BarButton({ label, onClick, disabled, active, children }: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className={`shrink-0 rounded-full p-2 hover:bg-m-overlay/10 disabled:opacity-30 ${active ? "text-m-primary" : "text-m-text"}`}
    >
      {children}
    </button>
  );
}

function Stepper({ label, value, onLess, onMore }: { label: string; value: string; onLess?: () => void; onMore?: () => void }) {
  const btn = "rounded-full bg-m-highest p-1.5 text-m-text hover:text-m-primary disabled:opacity-30";
  return (
    <div className="flex items-center gap-3 py-2">
      <span className="flex-1 text-sm text-m-text">{label}</span>
      <button className={btn} onClick={onLess} disabled={!onLess} aria-label={`${label} -`}>
        <Minus className="size-4" />
      </button>
      <span className="w-12 text-center text-sm text-m-muted" dir="ltr">
        {value}
      </span>
      <button className={btn} onClick={onMore} disabled={!onMore} aria-label={`${label} +`}>
        <Plus className="size-4" />
      </button>
    </div>
  );
}

function TextSettings() {
  const t = useT();
  const s = useAppStore();
  const step = (key: "novelFontSize" | "novelLineHeight" | "novelWidth", by: number, min: number, max: number) => {
    const next = Math.round((s[key] + by) * 10) / 10;
    return next < min || next > max ? undefined : () => s.setPref(key, next);
  };
  const chip = (active: boolean) =>
    `rounded-full px-3 py-1.5 text-xs font-medium ${active ? "bg-m-pill text-m-primary" : "bg-m-highest text-m-muted hover:text-m-text"}`;
  return (
    <div className="absolute end-3 top-full z-30 mt-2 w-80 rounded-2xl bg-m-high p-4 shadow-2xl">
      <Stepper
        label={t("novelFontSize")}
        value={String(s.novelFontSize)}
        onLess={step("novelFontSize", -1, 12, 44)}
        onMore={step("novelFontSize", 1, 12, 44)}
      />
      <Stepper
        label={t("novelLineHeight")}
        value={s.novelLineHeight.toFixed(1)}
        onLess={step("novelLineHeight", -0.1, 1.2, 3)}
        onMore={step("novelLineHeight", 0.1, 1.2, 3)}
      />
      <Stepper
        label={t("novelWidth")}
        value={String(s.novelWidth)}
        onLess={step("novelWidth", -80, 440, 1640)}
        onMore={step("novelWidth", 80, 440, 1640)}
      />
      <button
        onClick={() => s.setPref("novelJustify", !s.novelJustify)}
        className="flex w-full items-center gap-3 py-2 text-sm text-m-text"
      >
        <span className="flex-1 text-start">{t("novelJustify")}</span>
        <AlignJustify className={`size-5 ${s.novelJustify ? "text-m-primary" : "text-m-muted opacity-50"}`} />
      </button>
      <p className="pb-2 pt-3 text-xs font-semibold text-m-primary">{t("novelFont")}</p>
      <div className="flex flex-wrap gap-2">
        {(Object.keys(NOVEL_FONTS) as NovelFont[]).map((f) => (
          <button
            key={f}
            onClick={() => s.setPref("novelFont", f)}
            className={chip(s.novelFont === f)}
            style={{ fontFamily: NOVEL_FONTS[f].css }}
          >
            {NOVEL_FONTS[f].label}
          </button>
        ))}
      </div>
      <p className="pb-2 pt-4 text-xs font-semibold text-m-primary">{t("novelBackground")}</p>
      <div className="flex gap-3">
        {(Object.keys(NOVEL_THEMES) as NovelTheme[]).map((k) => (
          <button
            key={k}
            onClick={() => s.setPref("novelTheme", k)}
            aria-label={k}
            className={`flex size-9 items-center justify-center rounded-full border-2 text-sm ${s.novelTheme === k ? "border-m-primary" : "border-m-overlay/20"}`}
            style={{ background: NOVEL_THEMES[k].bg, color: NOVEL_THEMES[k].fg }}
          >
            {k === "app" ? "A" : "ع"}
          </button>
        ))}
      </div>
    </div>
  );
}

export default function NovelReader({ popout }: { popout: boolean }) {
  const t = useT();
  const { m } = useM();
  const s = useAppStore();
  const { setPage, closeReader, openAdjacentChapter, adjacentChapter, onChapterFinished, setReaderBookmark, language } = s;
  const { chapter, page } = s.reader!;
  const mangaId = chapter.mangaId;
  const title = s.detail?.manga.title ?? "";
  const next = adjacentChapter(1);
  const prev = adjacentChapter(-1);

  const [text, setText] = useState<CleanChapter | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [barsHidden, setBarsHidden] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const article = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    setText(null);
    setError(null);
    loadChapterText(chapter.id).then(
      (html) => {
        if (!live) return;
        const clean = cleanChapter(html);
        if (clean.content.textContent?.trim() || clean.content.querySelector("img")) setText(clean);
        else setError(t("novelEmptyChapter"));
      },
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [chapter.id, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  // Passing the site's check in the WebView brings the chapter back by itself.
  const failed = useRef(false);
  failed.current = error !== null;
  useEffect(() => {
    const off = listen("webview:cookies", () => failed.current && setAttempt((n) => n + 1));
    return () => void off.then((f) => f()).catch(() => {});
  }, []);

  // ---- position ----
  /** How far the text itself can be scrolled; the buttons below it don't count. */
  const range = () => {
    const [sc, el] = [scroller.current, article.current];
    return sc && el ? Math.max(0, el.offsetTop + el.offsetHeight - sc.clientHeight) : 0;
  };
  const pageRef = useRef(page);
  pageRef.current = page;
  const goTo = useCallback((percent: number) => {
    if (scroller.current) scroller.current.scrollTop = (percent / LAST) * range();
  }, []);
  /** Scrolls the app makes itself (opening, restyling) are not reading. */
  const settling = useRef(false);
  const settle = useCallback(
    (percent: number) => {
      settling.current = true;
      goTo(percent);
      requestAnimationFrame(() => requestAnimationFrame(() => (settling.current = false)));
    },
    [goTo],
  );

  useLayoutEffect(() => {
    if (!text || !article.current) return;
    article.current.replaceChildren(text.content.cloneNode(true));
    settle(pageRef.current);
    scroller.current?.focus({ preventScroll: true });
    // A chapter that fits on the screen has nothing to scroll: seeing it is reading it.
    if (range() === 0) setPage(LAST);
  }, [text, settle, setPage]);

  // Keep the place when the text is laid out anew.
  const { novelFont, novelFontSize, novelLineHeight, novelWidth, novelTheme, novelJustify } = s;
  useLayoutEffect(() => {
    if (text) settle(pageRef.current);
  }, [novelFont, novelFontSize, novelLineHeight, novelWidth, novelJustify]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => settle(pageRef.current));
    ro.observe(el);
    return () => ro.disconnect();
  }, [settle]);

  const onScroll = () => {
    if (!text || settling.current || !scroller.current) return;
    const max = range();
    const left = max - scroller.current.scrollTop;
    setPage(left <= 4 ? LAST : Math.min(LAST - 1, Math.floor((scroller.current.scrollTop / max) * LAST)));
  };

  useEffect(() => {
    if (text && page >= PRELOAD_AT && next) loadChapterText(next.id).catch(() => {});
  }, [text, page >= PRELOAD_AT, next?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- saving ----
  const loaded = useRef(false);
  loaded.current = text !== null;
  const saved = useRef(-1);
  const startedAt = useRef(Date.now());
  const save = useCallback(async () => {
    if (!loaded.current || saved.current === pageRef.current) return;
    saved.current = pageRef.current;
    const secs = Math.round((Date.now() - startedAt.current) / 1000);
    startedAt.current = Date.now();
    try {
      if (await api.updateProgress(chapter.id, pageRef.current, secs, useAppStore.getState().incognitoMode)) {
        onChapterFinished(mangaId);
      }
      notifyMain({ mangaId });
    } catch {
      /* progress is best-effort */
    }
  }, [chapter.id, mangaId, onChapterFinished]);
  useEffect(() => {
    if (!text) return;
    const id = setTimeout(() => void save(), 600);
    return () => clearTimeout(id);
  }, [text, page, save]);
  useEffect(() => () => void save(), [save]);

  const close = useCallback(async () => {
    await save();
    if (popout) await getCurrentWindow().close();
    else await closeReader();
  }, [save, popout, closeReader]);
  const go = useCallback(
    async (delta: 1 | -1) => {
      await save();
      // Buttons start the other chapter from where it was left, or its beginning.
      await openAdjacentChapter(delta);
    },
    [save, openAdjacentChapter],
  );

  useEffect(() => {
    if (!popout) return;
    const off = getCurrentWindow().onCloseRequested(async () => {
      await save();
      notifyMain({ mangaId });
    });
    return () => void off.then((f) => f()).catch(() => {});
  }, [popout, save, mangaId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.key === "Escape") {
        if (settingsOpen) setSettingsOpen(false);
        else void close();
      } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        // Forward is the direction the text runs in.
        void go((e.key === "ArrowLeft") === !!text?.rtl ? 1 : -1);
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [settingsOpen, close, go, text?.rtl]);

  const openWeb = async () => {
    try {
      const url = await api.getChapterWebUrl(chapter.id);
      if (url) await api.openWebviewWindow(url, title);
    } catch (e) {
      useAppStore.setState({ error: e instanceof Error ? e.message : String(e) });
    }
  };
  const bookmark = async () => {
    try {
      setReaderBookmark(await api.toggleChapterBookmark(chapter.id));
      notifyMain({ mangaId });
    } catch (e) {
      useAppStore.setState({ error: e instanceof Error ? e.message : String(e) });
    }
  };
  const switchWindow = async () => {
    await save();
    if (popout) {
      await dockToMain({ mangaId, chapterId: chapter.id, page: pageRef.current });
      await getCurrentWindow().close();
    } else {
      await api.openReaderWindow(mangaId, chapter.id, pageRef.current, title);
      await closeReader();
    }
  };

  const colors = NOVEL_THEMES[novelTheme] ?? NOVEL_THEMES.app;
  const chapterButton =
    "flex min-w-0 flex-1 items-center justify-center gap-2 rounded-2xl border border-current/20 px-4 py-3.5 text-sm font-medium hover:bg-current/10 disabled:opacity-30";

  return (
    <div className="relative flex h-full flex-col" style={{ background: colors.bg, color: colors.fg }}>
      {!barsHidden && (
        <header className="relative z-20 flex h-14 shrink-0 items-center gap-1 bg-m-surface px-3">
          <BarButton label={t("back")} onClick={() => void close()}>
            <ArrowLeft className="size-5 rtl:rotate-180" />
          </BarButton>
          <div className="min-w-0 flex-1 px-2">
            <p className="truncate text-sm font-medium text-m-text">{title}</p>
            <p className="truncate text-xs text-m-muted">{chapter.name}</p>
          </div>
          <BarButton label={m("action_bookmark")} active={chapter.bookmark} onClick={() => void bookmark()}>
            <Bookmark className={`size-5 ${chapter.bookmark ? "fill-current" : ""}`} />
          </BarButton>
          <BarButton label={m("action_open_in_web_view")} onClick={() => void openWeb()}>
            <Globe className="size-5" />
          </BarButton>
          <BarButton label={t(popout ? "returnToMainWindow" : "openInSeparateWindow")} onClick={() => void switchWindow()}>
            {popout ? <PanelLeftClose className="size-5" /> : <AppWindow className="size-5" />}
          </BarButton>
          <BarButton label={t("novelTextSettings")} active={settingsOpen} onClick={() => setSettingsOpen((v) => !v)}>
            <Type className="size-5" />
          </BarButton>
          {settingsOpen && <TextSettings />}
        </header>
      )}

      <div
        ref={scroller}
        tabIndex={0}
        onScroll={onScroll}
        onClick={() => {
          if (settingsOpen) setSettingsOpen(false);
          else if (!window.getSelection()?.toString()) setBarsHidden((v) => !v);
        }}
        className="relative min-h-0 flex-1 overflow-y-auto px-6 outline-none"
      >
        {error ? (
          <div className="flex h-full flex-col items-center justify-center gap-5 text-center" onClick={(e) => e.stopPropagation()}>
            <p className="max-w-lg text-sm select-text">{localizeError(language, error)}</p>
            <div className="flex gap-3">
              <button
                onClick={() => setAttempt((n) => n + 1)}
                className="flex items-center gap-2 rounded-full bg-m-primary px-5 py-2 text-sm font-semibold text-m-on-primary"
              >
                <RotateCw className="size-4" /> {m("action_retry")}
              </button>
              <button
                onClick={() => void openWeb()}
                className="flex items-center gap-2 rounded-full border border-current/30 px-5 py-2 text-sm font-semibold"
              >
                <Globe className="size-4" /> {m("action_open_in_web_view")}
              </button>
            </div>
          </div>
        ) : !text ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="size-8 animate-spin text-m-primary" />
          </div>
        ) : (
          <div className="mx-auto" style={{ maxWidth: novelWidth }}>
            <h1 className="pb-6 pt-10 text-center text-2xl font-semibold leading-snug" dir="auto">
              {chapter.name}
            </h1>
            <div
              ref={article}
              dir={text.rtl ? "rtl" : "ltr"}
              className="novel-text select-text"
              style={{
                fontFamily: NOVEL_FONTS[novelFont]?.css,
                fontSize: novelFontSize,
                lineHeight: novelLineHeight,
                textAlign: novelJustify ? "justify" : "start",
                whiteSpace: text.plain ? "pre-line" : undefined,
              }}
            />
            <div className="flex gap-3 pb-16 pt-12" onClick={(e) => e.stopPropagation()}>
              <button className={chapterButton} disabled={!prev} onClick={() => void go(-1)}>
                <ChevronLeft className="size-5 shrink-0 rtl:rotate-180" />
                <span className="truncate">{m("action_previous_chapter")}</span>
              </button>
              <button className={chapterButton} disabled={!next} onClick={() => void go(1)}>
                <span className="truncate">{next ? m("action_next_chapter") : m("transition_no_next")}</span>
                <ChevronRight className="size-5 shrink-0 rtl:rotate-180" />
              </button>
            </div>
          </div>
        )}
      </div>

      {!barsHidden && (
        <footer className="z-10 flex h-12 shrink-0 items-center gap-2 bg-m-surface px-3 text-m-text">
          <BarButton label={m("action_previous_chapter")} disabled={!prev} onClick={() => void go(-1)}>
            <ChevronLeft className="size-5 rtl:rotate-180" />
          </BarButton>
          <input
            type="range"
            min={0}
            max={LAST}
            value={page}
            disabled={!text}
            onChange={(e) => goTo(Number(e.target.value))}
            aria-label={`${page}%`}
            className="h-1 min-w-0 flex-1 accent-m-primary"
          />
          <span className="w-11 text-center text-xs text-m-muted" dir="ltr">
            {page}%
          </span>
          <BarButton label={m("action_next_chapter")} disabled={!next} onClick={() => void go(1)}>
            <ChevronRight className="size-5 rtl:rotate-180" />
          </BarButton>
        </footer>
      )}
    </div>
  );
}
