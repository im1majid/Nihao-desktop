import { ArrowRight, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api, getProxyUrl } from "../lib/tauri";
import { useAppStore, useM, useT } from "../store/useAppStore";
import type { MangaDetail, RemoteMangaItem } from "../types/manga";
import { Dialog, FilledButton, TextButton } from "./ui";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Mihon's migrate dialog: shows both entries, then replaces the library entry or copies it. */
export default function MigrateDialog({
  from,
  target,
  onClose,
}: {
  from: { id: number; title: string; sourceId: string };
  target: RemoteMangaItem;
  onClose: () => void;
}) {
  const t = useT();
  const { m } = useM();
  const sources = useAppStore((s) => s.sources);
  const migrateManga = useAppStore((s) => s.migrateManga);
  const [old, setOld] = useState<MangaDetail | null>(null);
  const [next, setNext] = useState<MangaDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const fail = (e: unknown) => live && setError(errorText(e));
    api.getMangaDetail(from.id).then((d) => live && setOld(d), fail);
    api.openRemoteManga(target.sourceId, target.url).then((d) => live && setNext(d), fail);
    return () => {
      live = false;
    };
  }, [from.id, target.sourceId, target.url]);

  const run = async (replace: boolean) => {
    if (!next) return;
    setBusy(true);
    setError(null);
    try {
      await migrateManga(from.id, next.manga.id, replace);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  const side = (title: string, sourceId: string, detail: MangaDetail | null) => (
    <div className="min-w-0 flex-1 rounded-xl bg-m-surface p-3">
      <p className="truncate font-medium text-m-text">{title}</p>
      <p className="truncate text-xs">{sources.find((s) => s.id === sourceId)?.name ?? sourceId}</p>
      <p className="mt-1 text-xs">
        {detail ? (
          `${detail.chapters.length} ${t("chaptersCount")}`
        ) : error ? (
          "—"
        ) : (
          <Loader2 className="size-3.5 animate-spin text-m-primary" />
        )}
      </p>
    </div>
  );
  const empty = next !== null && next.chapters.length === 0;
  const blocked = busy || !old || !next || empty;

  return (
    <Dialog
      title={t("migrateTitle")}
      onClose={() => !busy && onClose()}
      actions={
        <>
          <TextButton onClick={onClose} disabled={busy}>
            {t("cancel")}
          </TextButton>
          <TextButton onClick={() => void run(false)} disabled={blocked}>
            {t("migrateCopy")}
          </TextButton>
          <FilledButton onClick={() => void run(true)} disabled={blocked}>
            {busy ? <Loader2 className="size-5 animate-spin" /> : m("action_migrate")}
          </FilledButton>
        </>
      }
    >
      <div className="flex items-center gap-3">
        {target.cover && (
          <img src={getProxyUrl(target.cover, target.sourceId)} alt="" className="aspect-[2/3] w-16 shrink-0 rounded-lg bg-m-surface object-cover" />
        )}
        {side(from.title, from.sourceId, old)}
        <ArrowRight className="size-5 shrink-0 text-m-primary rtl:rotate-180" />
        {side(target.title, target.sourceId, next)}
      </div>
      <p className="mt-4">{t("migrateReplaceHint")}</p>
      {empty && <p className="mt-3 text-m-error">{t("migrateNoChapters")}</p>}
      {error && <p className="mt-3 break-words text-m-error">{error}</p>}
    </Dialog>
  );
}
