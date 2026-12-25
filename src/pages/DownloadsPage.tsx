import {
  ArrowLeft,
  BookOpenText,
  ChevronDown,
  FolderOpen,
  Images,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCw,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { localizeError } from "../lib/errors";
import { formatBytes } from "../lib/format";
import { api, getCoverUrl } from "../lib/tauri";
import { useAppStore, useM, useT } from "../store/useAppStore";
import type { DownloadedChapter, DownloadedEntry, DownloadedList, DownloadItem } from "../types/manga";

type Tab = "queue" | "downloaded";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const itemKey = (i: { chapterId: number | null; engineId: number | null }) => `${i.engineId}:${i.chapterId}`;

function IconBtn({ label, onClick, danger, children }: { label: string; onClick: () => void; danger?: boolean; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      title={label}
      aria-label={label}
      className={`shrink-0 rounded-full p-2 text-m-muted hover:bg-m-overlay/10 ${danger ? "hover:text-m-error" : "hover:text-m-text"}`}
    >
      {children}
    </button>
  );
}

function PillBtn({ onClick, danger, children }: { onClick: () => void; danger?: boolean; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`flex items-center gap-2 rounded-full bg-m-high px-4 py-2 text-xs font-semibold hover:bg-m-highest ${danger ? "text-m-error" : "text-m-primary"}`}
    >
      {children}
    </button>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
      <p className="text-4xl text-m-muted">(・_・)</p>
      <p className="max-w-md text-sm text-m-muted">{text}</p>
    </div>
  );
}

/** Mihon's download queue, and everything that is already downloaded. */
export default function DownloadsPage({ initialTab, onBack }: { initialTab: Tab; onBack: () => void }) {
  const t = useT();
  const { m } = useM();
  const [tab, setTab] = useState<Tab>(initialTab);
  const { downloadQueue, pollDownloads } = useAppStore();

  useEffect(() => {
    void pollDownloads();
  }, [pollDownloads, tab]);

  const tabs: { id: Tab; label: string }[] = [
    { id: "queue", label: downloadQueue.length ? `${t("downloadQueue")} (${downloadQueue.length})` : t("downloadQueue") },
    { id: "downloaded", label: m("label_downloaded") },
  ];
  return (
    <div className="flex h-full flex-col bg-m-bg">
      <header className="flex h-14 shrink-0 items-center gap-3 px-4">
        <button onClick={onBack} aria-label={t("back")} className="rounded-full p-2 text-m-text hover:bg-m-overlay/5">
          <ArrowLeft className="size-5 rtl:rotate-180" />
        </button>
        <h1 className="text-lg font-semibold text-m-text">{m("pref_category_downloads")}</h1>
      </header>
      <div className="flex shrink-0 border-b border-m-overlay/5" role="tablist">
        {tabs.map(({ id, label }) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`relative flex-1 py-3 text-sm font-medium ${tab === id ? "text-m-primary" : "text-m-muted hover:text-m-text"}`}
          >
            {label}
            {tab === id && <span className="absolute inset-x-10 bottom-0 h-0.5 rounded-full bg-m-primary" />}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">{tab === "queue" ? <Queue /> : <Downloaded />}</div>
    </div>
  );
}

function Queue() {
  const t = useT();
  const { m } = useM();
  const { language, downloadQueue, downloadsPaused, setDownloadsPaused, cancelDownloads, askConfirm } = useAppStore();
  if (downloadQueue.length === 0) return <Empty text={t("noDownloads")} />;

  const failed = downloadQueue.filter((d) => d.state === "error");
  const retry = async (items: DownloadItem[]) => {
    try {
      await api.downloadChapters(items.flatMap((i) => i.chapterId ?? []));
    } catch (e) {
      useAppStore.setState({ error: errText(e) });
    }
    await useAppStore.getState().pollDownloads();
  };
  const status = (d: DownloadItem) => {
    if (d.state === "error") return localizeError(language, d.error || t("downloadFailed"));
    if (d.state === "queued") return t(downloadsPaused ? "downloadsPaused" : "downloadWaiting");
    return d.progress === null ? t("downloading") : `${t("downloading")} ${Math.round(d.progress * 100)}%`;
  };
  return (
    <div className="mx-auto max-w-3xl p-4">
      <div className="flex flex-wrap gap-2 pb-3">
        {failed.length < downloadQueue.length && (
          <PillBtn onClick={() => void setDownloadsPaused(!downloadsPaused)}>
            {downloadsPaused ? <Play className="size-4" /> : <Pause className="size-4" />}
            {downloadsPaused ? m("action_resume") : t("pause")}
          </PillBtn>
        )}
        {failed.some((d) => d.chapterId !== null) && (
          <PillBtn onClick={() => void retry(failed)}>
            <RotateCw className="size-4" /> {t("retryFailed")}
          </PillBtn>
        )}
        <PillBtn danger onClick={() => void askConfirm(t("cancelAllDownloadsConfirm")).then((ok) => ok && void cancelDownloads())}>
          <X className="size-4" /> {t("cancelAll")}
        </PillBtn>
      </div>
      <ul className="space-y-1">
        {downloadQueue.map((d) => (
          <li key={itemKey(d)} className="flex items-center gap-3 rounded-xl bg-m-surface px-4 py-2.5">
            {d.engineId === null ? (
              <BookOpenText className="size-5 shrink-0 text-m-muted" />
            ) : (
              <Images className="size-5 shrink-0 text-m-muted" />
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-m-text">{d.mangaTitle}</p>
              <p className="truncate text-xs text-m-muted">{d.chapterName}</p>
              <p className={`truncate text-xs ${d.state === "error" ? "text-m-error" : "text-m-primary"}`} title={status(d)}>
                {status(d)}
              </p>
            </div>
            {d.state === "downloading" && <Loader2 className="size-4 shrink-0 animate-spin text-m-primary" />}
            {d.state === "error" && d.chapterId !== null && (
              <IconBtn label={m("action_retry")} onClick={() => void retry([d])}>
                <RotateCw className="size-4" />
              </IconBtn>
            )}
            <IconBtn danger label={m("action_cancel")} onClick={() => void cancelDownloads([d])}>
              <X className="size-4" />
            </IconBtn>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Downloaded() {
  const t = useT();
  const { m, mp } = useM();
  const { language, downloadQueue, deleteDownloads, askConfirm, openManga } = useAppStore();
  const [list, setList] = useState<DownloadedList | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setList(await api.getDownloaded());
    } catch (e) {
      setList({ entries: [], error: errText(e) });
    }
  }, []);
  // Chapters that leave the queue show up here.
  const waiting = downloadQueue.length;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      void load();
      return;
    }
    const id = setTimeout(() => void load(), 800);
    return () => clearTimeout(id);
  }, [load, waiting]);

  const remove = async (chapters: DownloadedChapter[], question?: string) => {
    if (question && !(await askConfirm(question))) return;
    setBusy(true);
    await deleteDownloads(chapters);
    await load();
    setBusy(false);
  };
  const openFolder = (novels: boolean, folder?: string) =>
    void api.openDownloadsFolder(novels, folder).catch((e) => useAppStore.setState({ error: errText(e) }));

  if (!list) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="size-7 animate-spin text-m-primary" />
      </div>
    );
  }
  const { entries, error } = list;
  const total = entries.reduce((n, e) => n + e.bytes, 0);
  const all = entries.flatMap((e) => e.chapters);
  const count = (n: number) => mp("manga_num_chapters", n);
  const keyOf = (e: DownloadedEntry) => `${e.isNovel}:${e.sourceName}:${e.folder}:${e.mangaId}`;
  return (
    <div className="mx-auto flex min-h-full max-w-3xl flex-col p-4">
      <div className="flex flex-wrap items-center gap-2 pb-3">
        <p className="me-auto text-sm text-m-muted">
          {entries.length > 0 && (
            <>
              {count(all.length)} · <bdi>{formatBytes(total)}</bdi>
            </>
          )}
        </p>
        <PillBtn onClick={() => openFolder(false)}>
          <FolderOpen className="size-4" /> {t("comicsFolder")}
        </PillBtn>
        <PillBtn onClick={() => openFolder(true)}>
          <FolderOpen className="size-4" /> {t("novelsFolder")}
        </PillBtn>
        <IconBtn label={t("refresh")} onClick={() => void load()}>
          <RefreshCw className={`size-4 ${busy ? "animate-spin" : ""}`} />
        </IconBtn>
        {all.length > 0 && (
          <PillBtn danger onClick={() => void remove(all, t("deleteAllDownloadsConfirm").replace("{0}", String(all.length)))}>
            <Trash2 className="size-4" /> {t("deleteAll")}
          </PillBtn>
        )}
      </div>
      {error && (
        <p className="mb-3 rounded-xl border border-m-error/30 bg-m-error/10 px-4 py-2.5 text-xs text-m-error select-text">
          {t("comicDownloadsUnavailable")} {localizeError(language, error)}
        </p>
      )}
      {entries.length === 0 ? (
        <div className="flex-1">
          <Empty text={t("nothingDownloaded")} />
        </div>
      ) : (
        <ul className="space-y-2">
          {entries.map((e) => {
            const key = keyOf(e);
            const { mangaId } = e;
            return (
              <li key={key} className="rounded-xl bg-m-surface">
                <div className="flex items-center gap-1 pe-2">
                  <button
                    onClick={() => setOpen(open === key ? null : key)}
                    aria-expanded={open === key}
                    className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-start"
                  >
                    {mangaId === null ? (
                      <span className="size-11 shrink-0 rounded-lg bg-m-high" />
                    ) : (
                      <img
                        src={getCoverUrl(mangaId)}
                        alt=""
                        loading="lazy"
                        className="size-11 shrink-0 rounded-lg bg-m-high object-cover"
                        onError={(ev) => (ev.currentTarget.style.visibility = "hidden")}
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-m-text">{e.title}</p>
                      <p className="truncate text-xs text-m-muted">
                        {t(e.isNovel ? "novels" : "comics")} · <bdi>{e.sourceName}</bdi> · {count(e.chapters.length)} ·{" "}
                        <bdi>{formatBytes(e.bytes)}</bdi>
                      </p>
                    </div>
                    <ChevronDown className={`size-4 shrink-0 text-m-muted transition-transform ${open === key ? "rotate-180" : ""}`} />
                  </button>
                  {mangaId !== null && (
                    <IconBtn label={t("openEntry")} onClick={() => void openManga(mangaId)}>
                      <BookOpenText className="size-4" />
                    </IconBtn>
                  )}
                  <IconBtn label={t("openInFolder")} onClick={() => openFolder(e.isNovel, e.folder)}>
                    <FolderOpen className="size-4" />
                  </IconBtn>
                  <IconBtn
                    danger
                    label={m("action_delete")}
                    onClick={() =>
                      void remove(
                        e.chapters,
                        t("deleteEntryDownloadsConfirm").replace("{0}", () => e.title).replace("{1}", String(e.chapters.length)),
                      )
                    }
                  >
                    <Trash2 className="size-4" />
                  </IconBtn>
                </div>
                {open === key && (
                  <ul className="border-t border-m-overlay/5 py-1">
                    {e.chapters.map((c) => (
                      <li key={itemKey(c)} className="flex items-center gap-2 pe-2 ps-6">
                        <span className="min-w-0 flex-1 truncate text-sm text-m-text">{c.name}</span>
                        <IconBtn danger label={`${m("action_delete")}: ${c.name}`} onClick={() => void remove([c])}>
                          <Trash2 className="size-4" />
                        </IconBtn>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
