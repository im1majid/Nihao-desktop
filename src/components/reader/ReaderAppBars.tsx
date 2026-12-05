// Mihon's ReaderAppBars: ReaderTopBar, the chapter navigator (horizontal above the bottom bar or a
// vertical pill at the side) and ReaderBottomBar.
import { useState, type ComponentType, type ReactNode, type SVGProps } from "react";
import {
  ArrowBack,
  Bookmark,
  BookmarkFilled,
  Crop,
  CropOff,
  Keep,
  KeepFilled,
  MoreVert,
  OpenInNew,
  Settings,
  SkipNext,
  SkipPrevious,
} from "../MihonIcons.generated";
import { Menu, MenuItem } from "../ui";
import { useAppStore, useM, useT } from "../../store/useAppStore";
import Slider from "./Slider";

export type ChapterNavigatorType = "horizontal_ltr" | "horizontal_rtl" | "vertical_left" | "vertical_right";

type Icon = ComponentType<SVGProps<SVGSVGElement>>;

const BAR_BG = "bg-m-surface/90";

function IconButton({ label, onClick, children, disabled }: { label: string; onClick: () => void; children: ReactNode; disabled?: boolean }) {
  return (
    <button
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="flex size-10 shrink-0 items-center justify-center rounded-full text-m-text hover:bg-m-overlay/10 disabled:opacity-40"
    >
      {children}
    </button>
  );
}

/** FilledIconButton with the bars' translucent container colour. */
function NavButton({ label, onClick, disabled, icon: I, rotate }: { label: string; onClick: () => void; disabled: boolean; icon: Icon; rotate?: boolean }) {
  return (
    <button
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={`flex size-10 shrink-0 items-center justify-center rounded-full ${BAR_BG} text-m-text hover:brightness-125 disabled:text-m-muted/50 disabled:hover:brightness-100`}
    >
      <I className={`size-6 ${rotate ? "rotate-90" : ""}`} />
    </button>
  );
}

export interface ReaderAppBarsProps {
  visible: boolean;
  mangaTitle: string;
  chapterTitle: string;
  onBack: () => void;
  /** Mihon opens the manga screen; left out in the pop-out window. */
  onClickTitle?: () => void;
  bookmarked: boolean;
  onToggleBookmark: () => void;
  /** Set in the main window: opens the reader in its own window. */
  onPopOut?: () => void;
  /** Set in the pop-out window: always-on-top pin and "return to main window". */
  alwaysOnTop?: boolean;
  onToggleAlwaysOnTop?: () => void;
  onDock?: () => void;
  onOpenInWebView?: () => void;
  onOpenInBrowser?: () => void;
  onShare?: () => void;

  navigatorType: ChapterNavigatorType;
  /** Fraction of the space between the bars the vertical navigator takes (0.65..1). */
  verticalNavigatorHeight: number;
  onNextChapter: () => void;
  enabledNext: boolean;
  onPreviousChapter: () => void;
  enabledPrevious: boolean;
  /** 1-based, as Mihon shows it. */
  currentPage: number;
  totalPages: number;
  onPageIndexChange: (index: number) => void;

  readingModeIcon: Icon;
  onClickReadingMode: () => void;
  orientationIcon: Icon;
  onClickOrientation: () => void;
  cropEnabled: boolean;
  onClickCropBorder: () => void;
  onClickSettings: () => void;
}

function PagePill({ vertical, reversed, current, total, onChange }: { vertical: boolean; reversed?: boolean; current: number; total: number; onChange: (i: number) => void }) {
  const t = useT();
  if (vertical) {
    return (
      <div className={`flex min-h-0 flex-1 flex-col items-center rounded-3xl ${BAR_BG} px-1 py-4 text-sm tabular-nums text-m-text`}>
        <span>{current}</span>
        <Slider vertical value={current} min={1} max={total} onChange={(v) => onChange(v - 1)} label={t("page")} className="my-2 min-h-0 flex-1" />
        <span>{total}</span>
      </div>
    );
  }
  return (
    <div
      dir={reversed ? "rtl" : "ltr"}
      className={`flex h-10 min-w-0 flex-1 items-center rounded-3xl ${BAR_BG} px-4 text-sm tabular-nums text-m-text`}
    >
      <span className="relative text-end">
        <span className="invisible">{total}</span>
        <span className="absolute inset-0">{current}</span>
      </span>
      <Slider value={current} min={1} max={total} reversed={reversed} onChange={(v) => onChange(v - 1)} label={t("page")} className="mx-2 flex-1" />
      <span>{total}</span>
    </div>
  );
}

export default function ReaderAppBars(p: ReaderAppBarsProps) {
  const { m } = useM();
  const t = useT();
  const language = useAppStore((s) => s.language);
  const [menu, setMenu] = useState(false);
  const vertical = p.navigatorType === "vertical_left" || p.navigatorType === "vertical_right";
  const onLeft = p.navigatorType === "vertical_left";
  const rtl = p.navigatorType === "horizontal_rtl";
  const multiPage = p.totalPages > 1;
  const show = p.visible;
  const slide = "transition-[transform,opacity] duration-200 ease-out";

  return (
    <div className="pointer-events-none absolute inset-0 z-20 flex flex-col" onClick={(e) => e.stopPropagation()}>
      {/* ReaderTopBar */}
      <header
        dir={language === "ar" ? "rtl" : "ltr"}
        className={`${slide} pointer-events-auto flex h-16 shrink-0 items-center gap-1 px-1 ${BAR_BG} ${show ? "" : "-translate-y-full opacity-0"}`}
        inert={!show}
      >
        <IconButton label={t("back")} onClick={p.onBack}>
          <ArrowBack className="size-6 rtl:-scale-x-100" />
        </IconButton>
        <button onClick={p.onClickTitle} disabled={!p.onClickTitle} className="min-w-0 flex-1 px-2 text-start">
          <p className="truncate text-lg leading-tight text-m-text">{p.mangaTitle}</p>
          <p className="truncate text-sm text-m-muted">{p.chapterTitle}</p>
        </button>
        <IconButton label={m(p.bookmarked ? "action_remove_bookmark" : "action_bookmark")} onClick={p.onToggleBookmark}>
          {p.bookmarked ? <BookmarkFilled className="size-6 text-m-primary" /> : <Bookmark className="size-6" />}
        </IconButton>
        {p.onToggleAlwaysOnTop && (
          <IconButton label={t("alwaysOnTop")} onClick={p.onToggleAlwaysOnTop}>
            {p.alwaysOnTop ? <KeepFilled className="size-6 text-m-primary" /> : <Keep className="size-6" />}
          </IconButton>
        )}
        {p.onPopOut && (
          <IconButton label={t("openInSeparateWindow")} onClick={p.onPopOut}>
            <OpenInNew className="size-6" />
          </IconButton>
        )}
        <div className="relative">
          <IconButton label={m("label_more")} onClick={() => setMenu((v) => !v)}>
            <MoreVert className="size-6" />
          </IconButton>
          <Menu open={menu} onClose={() => setMenu(false)}>
            {p.onOpenInWebView && <MenuItem onClick={() => (setMenu(false), p.onOpenInWebView!())}>{m("action_open_in_web_view")}</MenuItem>}
            {p.onOpenInBrowser && <MenuItem onClick={() => (setMenu(false), p.onOpenInBrowser!())}>{m("action_open_in_browser")}</MenuItem>}
            {p.onShare && <MenuItem onClick={() => (setMenu(false), p.onShare!())}>{m("action_share")}</MenuItem>}
            {p.onPopOut && <MenuItem onClick={() => (setMenu(false), p.onPopOut!())}>{t("openInSeparateWindow")}</MenuItem>}
            {p.onDock && <MenuItem onClick={() => (setMenu(false), p.onDock!())}>{t("returnToMainWindow")}</MenuItem>}
          </Menu>
        </div>
      </header>

      {/* Vertical chapter navigator */}
      <div className={`relative flex min-h-0 flex-1 ${onLeft ? "justify-start" : "justify-end"}`}>
        {vertical && (
          <div
            className={`${slide} pointer-events-auto flex flex-col items-center gap-2 self-end px-2 py-2 ${
              show ? "" : `${onLeft ? "-translate-x-full" : "translate-x-full"} opacity-0`
            }`}
            style={{ height: `${p.verticalNavigatorHeight * 100}%` }}
            inert={!show}
          >
            <NavButton label={m("action_previous_chapter")} onClick={p.onPreviousChapter} disabled={!p.enabledPrevious} icon={SkipPrevious} rotate />
            {multiPage ? (
              <PagePill vertical current={p.currentPage} total={p.totalPages} onChange={p.onPageIndexChange} />
            ) : (
              <span className="flex-1" />
            )}
            <NavButton label={m("action_next_chapter")} onClick={p.onNextChapter} disabled={!p.enabledNext} icon={SkipNext} rotate />
          </div>
        )}
      </div>

      {/* Horizontal navigator + ReaderBottomBar */}
      <div className={`${slide} pointer-events-auto flex shrink-0 flex-col gap-2 ${show ? "" : "translate-y-full opacity-0"}`} inert={!show}>
        {!vertical && (
          <div dir="ltr" className="flex items-center gap-2 px-2 sm:px-6">
            <NavButton
              label={m(rtl ? "action_next_chapter" : "action_previous_chapter")}
              onClick={rtl ? p.onNextChapter : p.onPreviousChapter}
              disabled={rtl ? !p.enabledNext : !p.enabledPrevious}
              icon={SkipPrevious}
            />
            {multiPage ? (
              <PagePill vertical={false} reversed={rtl} current={p.currentPage} total={p.totalPages} onChange={p.onPageIndexChange} />
            ) : (
              <span className="flex-1" />
            )}
            <NavButton
              label={m(rtl ? "action_previous_chapter" : "action_next_chapter")}
              onClick={rtl ? p.onPreviousChapter : p.onNextChapter}
              disabled={rtl ? !p.enabledPrevious : !p.enabledNext}
              icon={SkipNext}
            />
          </div>
        )}
        <div className={`flex h-14 items-center justify-evenly px-2 ${BAR_BG}`}>
          <IconButton label={m("viewer")} onClick={p.onClickReadingMode}>
            <p.readingModeIcon className="size-6" />
          </IconButton>
          <IconButton label={m("rotation_type")} onClick={p.onClickOrientation}>
            <p.orientationIcon className="size-6" />
          </IconButton>
          <IconButton label={m("pref_crop_borders")} onClick={p.onClickCropBorder}>
            {p.cropEnabled ? <Crop className="size-6" /> : <CropOff className="size-6" />}
          </IconButton>
          <IconButton label={m("action_settings")} onClick={p.onClickSettings}>
            <Settings className="size-6" />
          </IconButton>
        </div>
      </div>
    </div>
  );
}
