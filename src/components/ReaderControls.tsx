import { ArrowLeft, ChevronsLeft, ChevronsRight, Maximize } from "lucide-react";
import type { FitMode, ReaderMode } from "../types/manga";
import { useT } from "../store/useAppStore";

interface Props {
  visible: boolean;
  title: string;
  chapterName: string;
  page: number;
  total: number;
  mode: ReaderMode;
  fit: FitMode;
  onSeek: (page: number) => void;
  onMode: (m: ReaderMode) => void;
  onFit: (f: FitMode) => void;
  onBack: () => void;
  onFullscreen: () => void;
  onPrevChapter: () => void;
  onNextChapter: () => void;
}

const seg = (active: boolean) =>
  `px-2.5 py-1 text-xs rounded-full font-medium transition-colors ${
    active ? "bg-m-primary text-m-on-primary" : "text-m-text hover:bg-m-overlay/10"
  }`;

export default function ReaderControls(p: Props) {
  const t = useT();
  const hide = p.visible ? "opacity-100" : "pointer-events-none opacity-0";

  return (
    <>
      <div
        className={`absolute inset-x-0 top-0 z-20 flex items-center gap-3 bg-gradient-to-b from-black/80 to-transparent px-4 py-3 transition-opacity ${hide}`}
      >
        <button onClick={p.onBack} className="rounded-md p-1.5 hover:bg-m-overlay/10" title={`${t("back")} (Esc)`}>
          <ArrowLeft className="size-5 rtl:rotate-180" />
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{p.title}</p>
          <p className="truncate text-xs text-zinc-400">{p.chapterName}</p>
        </div>
        <button onClick={p.onPrevChapter} className="rounded-md p-1.5 hover:bg-m-overlay/10" title={t("prevChapter")}>
          <ChevronsLeft className="size-5 rtl:rotate-180" />
        </button>
        <button onClick={p.onNextChapter} className="rounded-md p-1.5 hover:bg-m-overlay/10" title={t("nextChapter")}>
          <ChevronsRight className="size-5 rtl:rotate-180" />
        </button>
        <button onClick={p.onFullscreen} className="rounded-md p-1.5 hover:bg-m-overlay/10" title={`${t("fullscreen")} (F)`}>
          <Maximize className="size-5" />
        </button>
      </div>

      <div
        className={`absolute inset-x-0 bottom-0 z-20 flex flex-col gap-2 bg-gradient-to-t from-black/85 to-transparent px-6 pb-4 pt-8 transition-opacity ${hide}`}
      >
        <div className="flex items-center gap-3">
          <span className="w-16 text-center text-xs tabular-nums text-zinc-300">
            {p.page + 1} / {p.total}
          </span>
          <input
            type="range"
            min={0}
            max={Math.max(0, p.total - 1)}
            value={p.page}
            dir={p.mode === "rtl" ? "rtl" : "ltr"}
            onChange={(e) => p.onSeek(Number(e.target.value))}
            className="h-1 flex-1 cursor-pointer accent-m-primary"
            aria-label={t("page")}
          />
        </div>
        <div className="flex flex-wrap items-center justify-center gap-4">
          <div className="flex gap-1 rounded-lg bg-m-overlay/5 p-1">
            {(["webtoon", "rtl", "ltr"] as const).map((m) => (
              <button key={m} onClick={() => p.onMode(m)} className={seg(p.mode === m)}>
                {t(m)}
              </button>
            ))}
          </div>
          <div className="flex gap-1 rounded-lg bg-m-overlay/5 p-1">
            {(
              [
                ["width", "fitWidth"],
                ["height", "fitHeight"],
                ["original", "fitOriginal"],
              ] as const
            ).map(([f, key]) => (
              <button key={f} onClick={() => p.onFit(f)} className={seg(p.fit === f)}>
                {t(key)}
              </button>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

