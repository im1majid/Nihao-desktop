// Root of the pop-out reader window: only the reader, opened at the chapter and page the main
// window asked for (window.__READER_REQUEST__ when made, `reader:open` when reused).
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Loader2, X } from "lucide-react";
import { useCallback, useEffect, useRef } from "react";
import ErrorBoundary from "./components/ErrorBoundary";
import { ConfirmHost } from "./components/ui";
import { useDiscordPresence } from "./lib/discordPresence";
import { type ReaderRequest } from "./lib/readerWindow";
import { api } from "./lib/tauri";
import ReaderPage from "./pages/ReaderPage";
import { useAppStore } from "./store/useAppStore";
import { applyTheme } from "./theme/applyTheme";

export default function PopoutReader() {
  const { language, themeId, themeMode, pureBlack, secureScreen, incognitoMode, reader, error, clearError } = useAppStore();

  // Discord Rich Presence for the pop-out reader (cleared when this window closes).
  useDiscordPresence();

  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = language === "ar" ? "rtl" : "ltr";
  }, [language]);

  useEffect(() => {
    applyTheme(themeId, themeMode, pureBlack);
    if (themeMode !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme(themeId, themeMode, pureBlack);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [themeId, themeMode, pureBlack]);

  useEffect(() => {
    const on = secureScreen === "always" || (secureScreen === "incognito" && incognitoMode);
    void api.setSecureScreen(on).catch(() => {});
  }, [secureScreen, incognitoMode]);

  const last = useRef("");
  const open = useCallback(async (req: ReaderRequest) => {
    const key = `${req.mangaId}:${req.chapterId}:${req.page}`;
    if (key === last.current) return; // StrictMode runs the first effect twice
    last.current = key;
    try {
      const detail = await api.getMangaDetail(req.mangaId);
      useAppStore.setState({ selectedMangaId: req.mangaId, detail });
      const chapter = detail.chapters.find((c) => c.id === req.chapterId);
      if (!chapter) throw new Error("Chapter not found");
      await useAppStore.getState().openChapter(chapter, req.page);
      void getCurrentWindow()
        .setTitle(detail.manga.title)
        .catch(() => {});
    } catch (e) {
      useAppStore.setState({ error: e instanceof Error ? e.message : String(e) });
    }
  }, []);

  useEffect(() => {
    if (window.__READER_REQUEST__) void open(window.__READER_REQUEST__);
    const off = listen<ReaderRequest>("reader:open", (e) => {
      last.current = "";
      void open(e.payload);
    });
    return () => void off.then((f) => f()).catch(() => {});
  }, [open]);

  return (
    <div className="relative h-full bg-black">
      {reader ? (
        <ErrorBoundary resetKey={`reader:${reader.chapter.id}`} onReset={() => void getCurrentWindow().close()}>
          <ReaderPage popout />
        </ErrorBoundary>
      ) : (
        !error && (
          <div className="flex h-full items-center justify-center text-m-primary">
            <Loader2 className="size-8 animate-spin" />
          </div>
        )
      )}
      {error && (
        <div className="absolute bottom-4 start-1/2 z-50 flex max-w-[90%] -translate-x-1/2 items-center gap-3 rounded-xl border border-m-error/40 bg-m-high px-4 py-2.5 text-sm text-m-error shadow-xl rtl:translate-x-1/2">
          <span className="select-text">{error}</span>
          <button onClick={clearError} className="rounded-full p-0.5 hover:bg-m-overlay/10" aria-label="Dismiss">
            <X className="size-4" />
          </button>
        </div>
      )}
      <ConfirmHost />
    </div>
  );
}
