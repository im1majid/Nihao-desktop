import { memo, useState } from "react";
import { getCoverUrl } from "../lib/tauri";
import { useAppStore, useT } from "../store/useAppStore";
import type { MangaWithCounts } from "../types/manga";

function MangaCard({ manga, onOpen }: { manga: MangaWithCounts; onOpen: (id: number) => void }) {
  const t = useT();
  const showUnreadBadge = useAppStore((s) => s.showUnreadBadge);
  const [failed, setFailed] = useState(!manga.cover);

  return (
    <button
      onClick={() => onOpen(manga.id)}
      className="group relative flex flex-col overflow-hidden rounded-[12px] bg-[#1A1F1F] text-start transition hover:-translate-y-0.5 hover:ring-1 hover:ring-[#4FD8EB]/60"
    >
      <div className="relative aspect-[2/3] w-full overflow-hidden bg-[#202626]">
        {failed ? (
          <div className="flex h-full items-center justify-center p-3 text-center text-sm text-[#899391]">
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
        {showUnreadBadge && manga.unreadCount > 0 && (
          <span
            className="absolute start-2 top-2 rounded-md bg-[#4FD8EB] px-1.5 py-0.5 text-xs font-bold text-[#00363D] shadow"
            title={`${manga.unreadCount} ${t("unread")}`}
          >
            {manga.unreadCount}
          </span>
        )}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent p-2.5 pt-10">
          <p className="line-clamp-2 text-sm font-medium leading-tight text-white drop-shadow">{manga.title}</p>
        </div>
      </div>
    </button>
  );
}

export default memo(MangaCard);
