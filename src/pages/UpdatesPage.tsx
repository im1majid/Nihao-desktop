import { Calendar, Check, Download, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { getCoverUrl } from "../lib/tauri";
import { useAppStore, useT } from "../store/useAppStore";
import type { Language, UpdateEntry } from "../types/manga";

function relativeTime(ts: number | null, lang: Language, t: ReturnType<typeof useT>): string {
  if (!ts) return t("never");
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - ts);
  if (diff < 60) return t("justNow");
  const mins = Math.floor(diff / 60);
  if (mins < 60) return `${mins} ${t("minutesAgo")}`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} ${t("hoursAgo")}`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days} ${t("daysAgo")}`;
  return new Date(ts * 1000).toLocaleDateString(lang);
}

function dayHeader(ts: number | null, lang: Language, t: ReturnType<typeof useT>): string {
  if (!ts) return t("today");
  const d = new Date(ts * 1000);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfDay) / 86_400_000);
  if (diffDays <= 0) return t("today");
  if (diffDays === 1) return t("yesterday");
  return d.toLocaleDateString(lang, { month: "2-digit", day: "2-digit", year: "2-digit" });
}

export default function UpdatesPage() {
  const t = useT();
  const {
    updates: rawUpdates,
    lastLibraryUpdate,
    refreshing,
    downloadQueue: rawQueue,
    language,
    loadUpdates,
    loadLastLibraryUpdate,
    refreshLibrary,
    openManga,
    queueDownload,
    showToast,
  } = useAppStore();

  const updates = rawUpdates ?? [];
  const downloadQueue = rawQueue ?? [];

  const [grouped, setGrouped] = useState(true);

  useEffect(() => {
    void loadUpdates();
    void loadLastLibraryUpdate();
  }, [loadUpdates, loadLastLibraryUpdate]);

  const groups = useMemo(() => {
    if (!grouped) return [{ label: "", items: updates }];
    const map = new Map<string, UpdateEntry[]>();
    for (const u of updates) {
      const k = dayHeader(u.dateUpload, language, t);
      const list = map.get(k);
      if (list) list.push(u);
      else map.set(k, [u]);
    }
    return Array.from(map, ([label, items]) => ({ label, items }));
  }, [updates, grouped, language, t]);

  const queuedIds = useMemo(() => new Set(downloadQueue.map((d) => d.chapterId)), [downloadQueue]);

  const downloadAll = () => {
    for (const u of updates) queueDownload(u);
    if (updates.length > 0) showToast(`${t("downloadQueue")}: +${updates.length}`);
  };

  return (
    <div className="flex h-full flex-col bg-[#111414]">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-white/5 px-6">
        <h1 className="text-xl font-semibold text-[#E1E3E3]">{t("updates")}</h1>
        <div className="ms-auto flex items-center gap-1">
          <button
            onClick={downloadAll}
            disabled={updates.length === 0}
            className="rounded-full p-2 text-[#E1E3E3] hover:bg-white/5 disabled:opacity-40"
            title={t("downloadAll")}
          >
            <Download className="size-5" />
          </button>
          <button
            onClick={() => setGrouped((v) => !v)}
            className={`rounded-full p-2 hover:bg-white/5 ${grouped ? "text-[#4FD8EB]" : "text-[#899391]"}`}
            title={t("groupByDate")}
          >
            <Calendar className="size-5" />
          </button>
          <button
            onClick={() => void refreshLibrary()}
            disabled={refreshing}
            className="rounded-full p-2 text-[#E1E3E3] hover:bg-white/5 disabled:opacity-50"
            title={t("refreshLibrary")}
          >
            <RefreshCw className={`size-5 ${refreshing ? "animate-spin text-[#4FD8EB]" : ""}`} />
          </button>
        </div>
      </header>

      <div className="border-b border-white/5 bg-[#1A1F1F]/60 px-6 py-2 text-xs text-[#899391]">
        {t("lastUpdatedPrefix")} <span className="text-[#E1E3E3]">{relativeTime(lastLibraryUpdate, language, t)}</span>
      </div>

      <div className="flex-1 overflow-y-auto">
        {updates.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <p className="text-3xl text-[#899391]">(・_・)</p>
            <p className="text-sm text-[#899391]">{t("noUpdates")}</p>
          </div>
        ) : (
          <div className="pb-6">
            {groups.map((g, gi) => (
              <section key={g.label || gi}>
                {g.label && (
                  <h2 className="sticky top-0 z-10 bg-[#111414]/95 px-6 py-2.5 text-xs font-semibold text-[#899391] backdrop-blur">
                    {g.label}
                  </h2>
                )}
                <ul>
                  {g.items.map((u) => {
                    const queued = queuedIds.has(u.chapterId);
                    return (
                      <li
                        key={u.chapterId}
                        className="flex items-center gap-3.5 px-6 py-2.5 transition-colors hover:bg-[#1A1F1F]"
                      >
                        <button
                          onClick={() => void openManga(u.mangaId)}
                          className="flex min-w-0 flex-1 items-center gap-3.5 text-start"
                        >
                          <img
                            src={getCoverUrl(u.mangaId)}
                            alt={u.mangaTitle}
                            loading="lazy"
                            className="size-11 shrink-0 rounded-lg bg-[#202626] object-cover"
                            onError={(e) => (e.currentTarget.style.visibility = "hidden")}
                          />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-[#E1E3E3]">{u.mangaTitle}</p>
                            <p className="truncate text-xs text-[#899391]">{u.chapterName}</p>
                          </div>
                        </button>
                        <button
                          onClick={() => {
                            queueDownload(u);
                            showToast(`${t("downloadQueue")}: ${u.chapterName}`);
                          }}
                          title={t("downloadQueue")}
                          className={`flex size-8 shrink-0 items-center justify-center rounded-full border transition ${
                            queued
                              ? "border-[#4FD8EB] bg-[#18544E] text-[#4FD8EB]"
                              : "border-[#4FD8EB]/50 text-[#4FD8EB] hover:bg-[#4FD8EB]/15"
                          }`}
                        >
                          {queued ? <Check className="size-4" /> : <Download className="size-4" />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

