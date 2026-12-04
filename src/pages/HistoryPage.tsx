import { Heart, Search, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { getCoverUrl } from "../lib/tauri";
import { useAppStore, useT } from "../store/useAppStore";
import type { HistoryEntry, Language } from "../types/manga";

function historyGroupLabel(ts: number | null, lang: Language, t: ReturnType<typeof useT>): string {
  if (!ts) return t("today");
  const d = new Date(ts * 1000);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfDay) / 86_400_000);
  if (diffDays <= 0) return t("today");
  if (diffDays === 1) return t("yesterday");
  if (diffDays < 7) return `${diffDays} ${t("daysAgo")}`;
  return d.toLocaleDateString(lang, { month: "2-digit", day: "2-digit", year: "2-digit" });
}

export default function HistoryPage() {
  const t = useT();
  const { history: rawHistory, language, loadHistory, openManga, toggleFavorite, deleteHistoryEntry, clearHistory } =
    useAppStore();
  const history = rawHistory ?? [];

  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return history;
    return history.filter(
      (h) => h.mangaTitle.toLowerCase().includes(q) || h.chapterName.toLowerCase().includes(q),
    );
  }, [history, query]);

  const groups = useMemo(() => {
    const map = new Map<string, HistoryEntry[]>();
    for (const h of filtered) {
      const k = historyGroupLabel(h.readAt, language, t);
      const list = map.get(k);
      if (list) list.push(h);
      else map.set(k, [h]);
    }
    return Array.from(map, ([label, items]) => ({ label, items }));
  }, [filtered, language, t]);

  const fmtTime = (ts: number | null) =>
    ts ? new Date(ts * 1000).toLocaleTimeString(language, { hour: "numeric", minute: "2-digit" }) : "";

  return (
    <div className="flex h-full flex-col bg-[#111414]">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-white/5 px-6">
        {searchOpen ? (
          <div className="flex flex-1 items-center gap-2 rounded-full bg-[#202626] px-4 py-1.5">
            <Search className="size-4 text-[#899391]" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("search")}
              className="flex-1 bg-transparent text-sm text-[#E1E3E3] outline-none select-text placeholder:text-[#899391]"
            />
            <button
              onClick={() => {
                setQuery("");
                setSearchOpen(false);
              }}
              className="rounded-full p-1 text-[#899391] hover:bg-white/5 hover:text-[#E1E3E3]"
            >
              <X className="size-4" />
            </button>
          </div>
        ) : (
          <>
            <h1 className="text-xl font-semibold text-[#E1E3E3]">{t("history")}</h1>
            <div className="ms-auto flex items-center gap-1">
              <button
                onClick={() => setSearchOpen(true)}
                className="rounded-full p-2 text-[#E1E3E3] hover:bg-white/5"
                title={t("search")}
              >
                <Search className="size-5" />
              </button>
              <button
                onClick={() => setConfirmClear(true)}
                disabled={history.length === 0}
                className="rounded-full p-2 text-[#E1E3E3] hover:bg-white/5 disabled:opacity-40"
                title={t("clearHistory")}
              >
                <Trash2 className="size-5" />
              </button>
            </div>
          </>
        )}
      </header>

      <div className="flex-1 overflow-y-auto">
        {filtered.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <p className="text-3xl text-[#899391]">(╯︵╰,)</p>
            <p className="text-sm text-[#899391]">{query ? t("noResults") : t("noHistory")}</p>
          </div>
        ) : (
          <div className="pb-6">
            {groups.map((g) => (
              <section key={g.label}>
                <h2 className="sticky top-0 z-10 bg-[#111414]/95 px-6 py-2.5 text-xs font-semibold text-[#899391] backdrop-blur">
                  {g.label}
                </h2>
                <ul>
                  {g.items.map((h) => (
                    <li
                      key={h.id}
                      className="flex items-center gap-3.5 px-6 py-2.5 transition-colors hover:bg-[#1A1F1F]"
                    >
                      <button
                        onClick={() => void openManga(h.mangaId)}
                        className="flex min-w-0 flex-1 items-center gap-3.5 text-start"
                      >
                        <img
                          src={getCoverUrl(h.mangaId)}
                          alt={h.mangaTitle}
                          loading="lazy"
                          className="h-14 w-10 shrink-0 rounded-lg bg-[#202626] object-cover"
                          onError={(e) => (e.currentTarget.style.visibility = "hidden")}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-[#E1E3E3]">{h.mangaTitle}</p>
                          <p className="truncate text-xs text-[#899391]">
                            {h.chapterNumber >= 0 ? `Ch. ${h.chapterNumber}` : h.chapterName}
                            {h.readAt ? ` - ${fmtTime(h.readAt)}` : ""}
                          </p>
                        </div>
                      </button>
                      {!h.inLibrary && (
                        <button
                          onClick={() => void toggleFavorite(h.mangaId)}
                          title={t("addToLibrary")}
                          className="rounded-full p-2 text-[#899391] hover:bg-white/5 hover:text-[#4FD8EB]"
                        >
                          <Heart className="size-4" />
                        </button>
                      )}
                      <button
                        onClick={() => void deleteHistoryEntry(h.id)}
                        title={t("delete")}
                        className="rounded-full p-2 text-[#899391] hover:bg-white/5 hover:text-[#F28B82]"
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>

      {confirmClear && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-[#202626] p-6 shadow-2xl">
            <h3 className="text-base font-semibold text-[#E1E3E3]">{t("clearHistory")}</h3>
            <p className="mt-2 text-sm text-[#899391]">{t("clearHistoryConfirm")}</p>
            <div className="mt-6 flex justify-end gap-2">
              <button
                onClick={() => setConfirmClear(false)}
                className="rounded-full px-4 py-2 text-sm font-medium text-[#4FD8EB] hover:bg-white/5"
              >
                {t("cancel")}
              </button>
              <button
                onClick={() => {
                  setConfirmClear(false);
                  void clearHistory();
                }}
                className="rounded-full bg-[#F28B82] px-4 py-2 text-sm font-semibold text-[#111414] hover:opacity-90"
              >
                {t("confirm")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

