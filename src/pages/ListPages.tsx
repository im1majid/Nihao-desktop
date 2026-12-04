import { FolderPlus } from "lucide-react";
import { useEffect } from "react";
import type { Language } from "../types/manga";
import { useAppStore, useT } from "../store/useAppStore";

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="h-full overflow-y-auto px-8 py-6">
      <h1 className="mb-4 text-xl font-semibold">{title}</h1>
      {children}
    </div>
  );
}

const fmt = (s: number | null, lang: Language) => (s ? new Date(s * 1000).toLocaleString(lang) : "");

export function UpdatesPage() {
  const t = useT();
  const { updates, loadUpdates, openManga, language } = useAppStore();
  useEffect(() => void loadUpdates(), [loadUpdates]);
  return (
    <Shell title={t("updates")}>
      {updates.length === 0 && <p className="text-zinc-500">{t("noUpdates")}</p>}
      <ul className="divide-y divide-white/5 rounded-xl border border-white/5 bg-[#10131a]">
        {updates.map((u) => (
          <li key={u.chapterId}>
            <button onClick={() => openManga(u.mangaId)} className="flex w-full items-center justify-between gap-4 px-4 py-3 text-start hover:bg-white/5">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{u.mangaTitle}</p>
                <p className="truncate text-xs text-zinc-500">{u.chapterName}</p>
              </div>
              <span className="shrink-0 text-xs text-zinc-500">{fmt(u.dateUpload, language)}</span>
            </button>
          </li>
        ))}
      </ul>
    </Shell>
  );
}

export function HistoryPage() {
  const t = useT();
  const { history, loadHistory, openManga, language } = useAppStore();
  useEffect(() => void loadHistory(), [loadHistory]);
  return (
    <Shell title={t("history")}>
      {history.length === 0 && <p className="text-zinc-500">{t("noHistory")}</p>}
      <ul className="divide-y divide-white/5 rounded-xl border border-white/5 bg-[#10131a]">
        {history.map((h) => (
          <li key={h.id}>
            <button onClick={() => openManga(h.mangaId)} className="flex w-full items-center justify-between gap-4 px-4 py-3 text-start hover:bg-white/5">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{h.mangaTitle}</p>
                <p className="truncate text-xs text-zinc-500">{h.chapterName}</p>
              </div>
              <span className="shrink-0 text-xs text-zinc-500">{fmt(h.readAt, language)}</span>
            </button>
          </li>
        ))}
      </ul>
    </Shell>
  );
}

export function BrowsePage() {
  const t = useT();
  const { sources, loadSources, importFolder, loading } = useAppStore();
  useEffect(() => void loadSources(), [loadSources]);
  return (
    <Shell title={t("sources")}>
      <ul className="space-y-2">
        {sources.map((s) => (
          <li key={s.id} className="flex items-center justify-between rounded-xl border border-white/5 bg-[#10131a] px-4 py-3">
            <div>
              <p className="text-sm font-medium">{s.isLocal ? t("localSource") : s.name}</p>
              <p className="text-xs uppercase text-zinc-500">{s.lang}</p>
            </div>
            {s.isLocal && (
              <button
                onClick={importFolder}
                disabled={loading}
                className="flex items-center gap-2 rounded-lg bg-indigo-500 px-3 py-1.5 text-sm text-white hover:bg-indigo-400 disabled:opacity-60"
              >
                <FolderPlus className="size-4" /> {t("importFolder")}
              </button>
            )}
          </li>
        ))}
      </ul>
    </Shell>
  );
}

const select =
  "rounded-lg border border-white/10 bg-[#12151c] px-3 py-2 text-sm outline-none focus:border-indigo-400/50";

export function SettingsPage() {
  const t = useT();
  const { language, setLanguage, defaultMode, setDefaultMode, defaultFit, setDefaultFit } = useAppStore();
  const row = "flex items-center justify-between rounded-xl border border-white/5 bg-[#10131a] px-4 py-3";
  return (
    <Shell title={t("settings")}>
      <div className="max-w-xl space-y-2">
        <label className={row}>
          <span className="text-sm">{t("language")}</span>
          <select className={select} value={language} onChange={(e) => setLanguage(e.target.value as Language)}>
            <option value="en">English</option>
            <option value="ar">العربية</option>
          </select>
        </label>
        <label className={row}>
          <span className="text-sm">{t("readerMode")}</span>
          <select className={select} value={defaultMode} onChange={(e) => setDefaultMode(e.target.value as typeof defaultMode)}>
            <option value="webtoon">{t("webtoon")}</option>
            <option value="rtl">{t("rtl")}</option>
            <option value="ltr">{t("ltr")}</option>
          </select>
        </label>
        <label className={row}>
          <span className="text-sm">{t("fitMode")}</span>
          <select className={select} value={defaultFit} onChange={(e) => setDefaultFit(e.target.value as typeof defaultFit)}>
            <option value="width">{t("fitWidth")}</option>
            <option value="height">{t("fitHeight")}</option>
            <option value="original">{t("fitOriginal")}</option>
          </select>
        </label>
        <p className="px-1 pt-2 text-xs text-zinc-500">{t("shortcuts")}</p>
      </div>
    </Shell>
  );
}

