import { memo, useState } from "react";
import { getCoverUrl } from "../lib/tauri";
import type { MangaWithCounts } from "../types/manga";
import { useT } from "../store/useAppStore";

function MangaCard({ manga, onOpen }: { manga: MangaWithCounts; onOpen: (id: number) => void }) {
  const t = useT();
  const [failed, setFailed] = useState(!manga.cover);

  return (
    <button
      onClick={() => onOpen(manga.id)}
      className="group relative flex flex-col overflow-hidden rounded-xl border border-white/5 bg-[#12151c] text-start transition hover:-translate-y-0.5 hover:border-indigo-400/40 hover:shadow-lg hover:shadow-indigo-500/10"
    >
      <div className="relative aspect-[2/3] w-full overflow-hidden bg-[#1a1e29]">
        {failed ? (
          <div className="flex h-full items-center justify-center p-3 text-center text-sm text-zinc-500">
            {manga.title}
          </div>
        ) : (
          <img
            src={getCoverUrl(manga.id)}
            alt={manga.title}
            loading="lazy"
            decoding="async"
            draggable={false}
            onError={() => setFailed(true)}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        )}
        {manga.unreadCount > 0 && (
          <span
            className="absolute start-2 top-2 rounded-md bg-indigo-500 px-1.5 py-0.5 text-xs font-semibold text-white shadow"
            title={`${manga.unreadCount} ${t("unread")}`}
          >
            {manga.unreadCount}
          </span>
        )}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 to-transparent p-2 pt-8">
          <p className="line-clamp-2 text-sm font-medium leading-tight text-zinc-100">{manga.title}</p>
        </div>
      </div>
    </button>
  );
}

export default memo(MangaCard);

