// Discord Rich Presence: each window (main and pop-out reader) reports what its reader shows.
// The backend keeps one presence per window, so a closed reader or window clears only its own.
// Everything here is best-effort: if Discord isn't there, calls succeed silently and nothing shows.
import { useEffect } from "react";
import { useAppStore } from "../store/useAppStore";
import { isNovelSource } from "./novel";
import { api } from "./tauri";

const ignore = () => {};

export function useDiscordPresence() {
  const enabled = useAppStore((s) => s.discordRpc);
  const showIdle = useAppStore((s) => s.discordShowIdle);
  const incognito = useAppStore((s) => s.incognitoMode);
  const active = enabled && !incognito;

  // Setting (and Incognito) → backend. Connects lazily; off clears and disconnects.
  useEffect(() => {
    void api.setDiscordRpcEnabled(active, showIdle).catch(ignore);
  }, [active, showIdle]);

  // Reader state. `reader.chapter` follows continuous reading into the next chapter.
  const chapter = useAppStore((s) => s.reader?.chapter);
  const page = useAppStore((s) => (isNovelSource(s.detail?.manga.sourceId) ? 0 : (s.reader?.page ?? 0)));
  // Novels have no pages to count.
  const total = useAppStore((s) => (isNovelSource(s.detail?.manga.sourceId) ? 0 : (s.reader?.pages.length ?? 0)));
  const manga = useAppStore((s) => s.detail?.manga);
  const title = manga && chapter && manga.id === chapter.mangaId ? manga.title : "";
  const cover = manga?.cover ?? null;

  useEffect(() => {
    if (!active) return;
    if (!chapter || !title) {
      void api.clearDiscordPresence().catch(ignore);
      return;
    }
    void api
      .updateDiscordPresence({
        mangaTitle: title,
        chapterNumber: chapter.chapterNumber,
        chapterTitle: chapter.name || null,
        coverUrl: cover,
        mangaId: chapter.mangaId,
        page: total > 0 ? Math.min(page + 1, total) : 0,
        totalPages: total,
        isReading: true,
      })
      .catch(ignore);
  }, [active, title, cover, chapter?.id, chapter?.name, chapter?.chapterNumber, page, total]); // eslint-disable-line react-hooks/exhaustive-deps

  // Leaving the window's reader (unmount) clears it right away.
  useEffect(() => () => void api.clearDiscordPresence().catch(ignore), []);
}
