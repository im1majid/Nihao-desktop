import { ArrowLeft, ArrowDownUp, Bookmark, CheckCircle2, Circle, Heart, Play } from "lucide-react";
import { useState } from "react";
import { getCoverUrl, api } from "../lib/tauri";
import { useAppStore, useT } from "../store/useAppStore";
import type { TKey } from "../i18n";

export default function MangaDetailPage() {
  const t = useT();
  const { detail, language, closeManga, openChapter, toggleFavorite, setMangaCategories, refreshDetail } =
    useAppStore();
  const [desc, setDesc] = useState(false);
  const [newestFirst, setNewestFirst] = useState(true);

  if (!detail) return null;
  const { manga, chapters, categories } = detail;

  const ordered = newestFirst ? [...chapters].reverse() : chapters;
  const resume = chapters.find((c) => !c.read);
  const started = chapters.some((c) => c.read || c.lastPageRead > 0);
  const userCategories = categories.filter((c) => c.id > 0);

  const toggleCategory = (id: number) => {
    const ids = manga.categoryIds.includes(id) ? manga.categoryIds.filter((x) => x !== id) : [...manga.categoryIds, id];
    void setMangaCategories(manga.id, ids);
  };

  const fmtDate = (s: number | null) => (s ? new Date(s * 1000).toLocaleDateString(language) : "");

  return (
    <div className="h-full overflow-y-auto">
      <div className="relative overflow-hidden">
        <img
          src={getCoverUrl(manga.id)}
          alt=""
          aria-hidden
          className="absolute inset-0 h-full w-full scale-110 object-cover opacity-25 blur-2xl"
          onError={(e) => (e.currentTarget.style.display = "none")}
        />
        <div className="absolute inset-0 bg-gradient-to-b from-transparent to-[#0b0d12]" />
        <div className="relative px-8 pb-6 pt-4">
          <button onClick={closeManga} className="mb-4 flex items-center gap-2 rounded-md px-2 py-1 text-sm text-zinc-300 hover:bg-white/10">
            <ArrowLeft className="size-4 rtl:rotate-180" /> {t("back")}
          </button>
          <div className="flex gap-6">
            <img
              src={getCoverUrl(manga.id)}
              alt={manga.title}
              draggable={false}
              className="aspect-[2/3] w-44 shrink-0 rounded-xl bg-[#1a1e29] object-cover shadow-2xl"
              onError={(e) => (e.currentTarget.style.visibility = "hidden")}
            />
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <h1 className="text-2xl font-semibold leading-tight">{manga.title}</h1>
              {(manga.author || manga.artist) && (
                <p className="text-sm text-zinc-400">{[manga.author, manga.artist].filter((x, i, a) => x && a.indexOf(x) === i).join(" · ")}</p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-md bg-indigo-500/20 px-2 py-0.5 text-xs text-indigo-200">
                  {t(`status${manga.status}` as TKey)}
                </span>
                {manga.genres.map((g) => (
                  <span key={g} className="rounded-full bg-white/5 px-2.5 py-0.5 text-xs text-zinc-300">
                    {g}
                  </span>
                ))}
              </div>
              {manga.description && (
                <p
                  onClick={() => setDesc(!desc)}
                  className={`cursor-pointer whitespace-pre-line text-sm leading-relaxed text-zinc-400 select-text ${desc ? "" : "line-clamp-3"}`}
                >
                  {manga.description}
                </p>
              )}
              <div className="mt-2 flex flex-wrap items-center gap-3">
                {resume && (
                  <button
                    onClick={() => openChapter(resume)}
                    className="flex items-center gap-2 rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400"
                  >
                    <Play className="size-4 rtl:rotate-180" /> {started ? t("continueReading") : t("startReading")}
                  </button>
                )}
                <button
                  onClick={() => toggleFavorite(manga.id)}
                  className={`flex items-center gap-2 rounded-lg border px-4 py-2 text-sm transition-colors ${
                    manga.favorite ? "border-pink-400/40 bg-pink-500/10 text-pink-300" : "border-white/10 text-zinc-300 hover:bg-white/5"
                  }`}
                >
                  <Heart className={`size-4 ${manga.favorite ? "fill-current" : ""}`} />
                  {manga.favorite ? t("inLibrary") : t("addToLibrary")}
                </button>
              </div>
              {manga.favorite && userCategories.length > 0 && (
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <span className="text-xs text-zinc-500">{t("categories")}:</span>
                  {userCategories.map((c) => (
                    <button
                      key={c.id}
                      onClick={() => toggleCategory(c.id)}
                      className={`rounded-full px-2.5 py-0.5 text-xs ${
                        manga.categoryIds.includes(c.id) ? "bg-indigo-500 text-white" : "bg-white/5 text-zinc-300 hover:bg-white/10"
                      }`}
                    >
                      {c.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <section className="px-8 pb-10">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-lg font-medium">
            {t("chapters")} <span className="text-sm text-zinc-500">({chapters.length})</span>
          </h2>
          <button onClick={() => setNewestFirst(!newestFirst)} className="flex items-center gap-1.5 rounded-md px-2 py-1 text-sm text-zinc-400 hover:bg-white/5" title={t("sort")}>
            <ArrowDownUp className="size-4" />
          </button>
        </div>
        {chapters.length === 0 && <p className="text-sm text-zinc-500">{t("noChapters")}</p>}
        <ul className="divide-y divide-white/5 overflow-hidden rounded-xl border border-white/5 bg-[#10131a]">
          {ordered.map((c) => (
            <li key={c.id} className={`group flex items-center gap-3 px-4 py-2.5 hover:bg-white/5 ${c.read ? "opacity-55" : ""}`}>
              <button onClick={() => openChapter(c)} className="flex min-w-0 flex-1 items-center gap-3 text-start">
                {c.read ? <CheckCircle2 className="size-4 shrink-0 text-emerald-400" /> : <Circle className="size-4 shrink-0 text-indigo-400" />}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{c.name}</p>
                  <p className="text-xs text-zinc-500">
                    {fmtDate(c.dateUpload)}
                    {!c.read && c.lastPageRead > 0 && c.pageCount > 0 && ` · ${t("page")} ${c.lastPageRead + 1}/${c.pageCount}`}
                  </p>
                </div>
              </button>
              <button
                onClick={async () => {
                  await api.toggleChapterBookmark(c.id);
                  await refreshDetail();
                }}
                title={t("bookmark")}
                className={`rounded p-1 ${c.bookmark ? "text-amber-400" : "text-zinc-600 opacity-0 group-hover:opacity-100"}`}
              >
                <Bookmark className={`size-4 ${c.bookmark ? "fill-current" : ""}`} />
              </button>
              <button
                onClick={async () => {
                  await api.markChapterRead(c.id, !c.read);
                  await refreshDetail();
                }}
                title={c.read ? t("markUnread") : t("markRead")}
                className="rounded p-1 text-zinc-600 opacity-0 hover:text-zinc-200 group-hover:opacity-100"
              >
                <CheckCircle2 className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

