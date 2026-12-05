// Mihon's reader sheets: ReadingModeSelectDialog, OrientationSelectDialog (both built on
// ModeSelectionDialog) and the three-tab ReaderSettingsDialog.
import { useEffect, useState, type ReactNode } from "react";
import {
  Check,
  Mobile,
  MobileGear,
  MobileLandscape,
  MobileLockLandscape,
  MobileLockPortrait,
  MobileRotate,
  ReaderLeftToRight,
  ReaderLongStrip,
  ReaderLongStripGaps,
  ReaderRightToLeft,
  ReaderVertical,
} from "../MihonIcons.generated";
import {
  COLOR_FILTER_MODES,
  FLASH_COLORS,
  INVERT_MODES,
  MILLI_CONVERSION,
  ORIENTATIONS,
  READING_MODES,
  SCALE_TYPES,
  TAP_ZONES,
  WEBTOON_PADDING_MAX,
  ZOOM_STARTS,
  argb,
  isWebtoon,
  withChannel,
  type ReaderOrientation,
  type TappingInvertMode,
} from "../../reader/settings";
import { useAppStore, useM, type Prefs, type ReaderBackground } from "../../store/useAppStore";
import type { ReaderMode } from "../../types/manga";
import { CheckboxItem, ChipRow, FilterChip, HeadingItem, IconGrid, IconToggle, SliderItem } from "./SettingsItems";

export const MODE_ICONS: Record<ReaderMode | "default", typeof Mobile> = {
  default: MobileGear,
  ltr: ReaderLeftToRight,
  rtl: ReaderRightToLeft,
  vertical: ReaderVertical,
  webtoon: ReaderLongStrip,
  continuous_vertical: ReaderLongStripGaps,
};

export const ORIENTATION_ICONS: Record<ReaderOrientation | "default", typeof Mobile> = {
  default: MobileRotate,
  free: MobileRotate,
  portrait: Mobile,
  landscape: MobileLandscape,
  locked_portrait: MobileLockPortrait,
  locked_landscape: MobileLockLandscape,
  reverse_portrait: Mobile,
};

/** Mihon's AdaptiveSheet: a bottom sheet, centred and width-capped on wide windows. */
export function Sheet({
  onClose,
  children,
  dim = true,
  className = "",
}: {
  onClose: () => void;
  children: ReactNode;
  dim?: boolean;
  className?: string;
}) {
  const language = useAppStore((s) => s.language);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return (
    <div
      className={`absolute inset-0 z-40 flex items-end justify-center transition-colors ${dim ? "bg-black/50" : "bg-transparent"}`}
      onPointerDown={onClose}
      onClick={(e) => e.stopPropagation()}
      dir={language === "ar" ? "rtl" : "ltr"}
    >
      <div
        onPointerDown={(e) => e.stopPropagation()}
        className={`reader-sheet-in flex w-full max-w-[640px] flex-col overflow-hidden rounded-t-[28px] bg-m-surface text-m-text shadow-2xl ${className}`}
      >
        <div className="mx-auto mb-1 mt-4 h-1 w-8 shrink-0 rounded-full bg-m-muted/60" />
        {children}
      </div>
    </div>
  );
}

/** ModeSelectionDialog: the choices, then "Revert to default" and "Apply". */
function ModeSelection({ onApply, onUseDefault, children }: { onApply: () => void; onUseDefault?: () => void; children: ReactNode }) {
  const { m } = useM();
  return (
    <div className="py-4">
      {children}
      <div className="flex items-center px-6 pt-3">
        {onUseDefault && (
          <button onClick={onUseDefault} className="h-10 rounded-full border border-m-muted/60 px-6 text-sm font-medium text-m-primary hover:bg-m-overlay/5">
            {m("action_revert_to_default")}
          </button>
        )}
        <span className="flex-1" />
        <button
          onClick={onApply}
          className="flex h-10 items-center gap-2 rounded-full bg-m-pill px-6 text-sm font-medium text-m-text hover:brightness-110"
        >
          <Check className="size-[18px]" />
          {m("action_apply")}
        </button>
      </div>
    </div>
  );
}

export function ReadingModeSheet({
  current,
  onChange,
  onClose,
}: {
  current: ReaderMode | undefined;
  onChange: (m: ReaderMode | undefined) => void;
  onClose: () => void;
}) {
  const { m } = useM();
  const defaultMode = useAppStore((s) => s.defaultMode);
  const [selected, setSelected] = useState<ReaderMode>(current ?? defaultMode);
  return (
    <Sheet onClose={onClose}>
      <ModeSelection onApply={() => onChange(selected)} onUseDefault={current !== undefined ? () => onChange(undefined) : undefined}>
        <IconGrid label={m("pref_category_reading_mode")}>
          {READING_MODES.map(({ mode, label }) => (
            <IconToggle key={mode} checked={mode === selected} onClick={() => setSelected(mode)} icon={MODE_ICONS[mode]} title={m(label)} />
          ))}
        </IconGrid>
      </ModeSelection>
    </Sheet>
  );
}

export function OrientationSheet({
  current,
  onChange,
  onClose,
}: {
  current: ReaderOrientation | undefined;
  onChange: (o: ReaderOrientation | undefined) => void;
  onClose: () => void;
}) {
  const { m } = useM();
  const defaultOrientation = useAppStore((s) => s.defaultOrientation);
  const [selected, setSelected] = useState<ReaderOrientation>(current ?? defaultOrientation);
  return (
    <Sheet onClose={onClose}>
      <ModeSelection onApply={() => onChange(selected)} onUseDefault={current !== undefined ? () => onChange(undefined) : undefined}>
        <IconGrid label={m("rotation_type")}>
          {ORIENTATIONS.map(({ value, label }) => (
            <IconToggle
              key={value}
              checked={value === selected}
              onClick={() => setSelected(value)}
              icon={ORIENTATION_ICONS[value]}
              title={m(label)}
            />
          ))}
        </IconGrid>
      </ModeSelection>
    </Sheet>
  );
}

// ---------------------------------------------------------------------------
// ReaderSettingsDialog
// ---------------------------------------------------------------------------

function usePrefs() {
  const store = useAppStore();
  const set = <K extends keyof Prefs>(k: K, v: Prefs[K]) => store.setPref(k, v);
  return { store, set };
}

function TapZonesItems({
  selected,
  onSelect,
  invert,
  onInvert,
}: {
  selected: number;
  onSelect: (v: number) => void;
  invert: TappingInvertMode;
  onInvert: (v: TappingInvertMode) => void;
}) {
  const { m } = useM();
  return (
    <>
      <ChipRow label={m("pref_viewer_nav")}>
        {TAP_ZONES.map((label, i) => (
          <FilterChip key={label} selected={selected === i} onClick={() => onSelect(i)}>
            {m(label)}
          </FilterChip>
        ))}
      </ChipRow>
      {selected !== 5 && (
        <ChipRow label={m("pref_read_with_tapping_inverted")}>
          {INVERT_MODES.map(({ value, label }) => (
            <FilterChip key={value} selected={invert === value} onClick={() => onInvert(value)}>
              {m(label)}
            </FilterChip>
          ))}
        </ChipRow>
      )}
    </>
  );
}

function ReadingModePage({ mangaId, mode }: { mangaId: number; mode: ReaderMode }) {
  const { m } = useM();
  const { store, set } = usePrefs();
  const flags = store.readerSeries[String(mangaId)] ?? {};
  return (
    <>
      <HeadingItem>{m("pref_category_for_this_series")}</HeadingItem>
      <ChipRow label={m("pref_category_reading_mode")}>
        <FilterChip selected={flags.mode === undefined} onClick={() => store.setSeriesReader(mangaId, { mode: undefined })}>
          {m("label_default")}
        </FilterChip>
        {READING_MODES.map(({ mode: v, label }) => (
          <FilterChip key={v} selected={flags.mode === v} onClick={() => store.setSeriesReader(mangaId, { mode: v })}>
            {m(label)}
          </FilterChip>
        ))}
      </ChipRow>
      <ChipRow label={m("rotation_type")}>
        <FilterChip selected={flags.orientation === undefined} onClick={() => store.setSeriesReader(mangaId, { orientation: undefined })}>
          {m("label_default")}
        </FilterChip>
        {ORIENTATIONS.map(({ value, label }) => (
          <FilterChip key={value} selected={flags.orientation === value} onClick={() => store.setSeriesReader(mangaId, { orientation: value })}>
            {m(label)}
          </FilterChip>
        ))}
      </ChipRow>

      {isWebtoon(mode) ? (
        <>
          <HeadingItem>{m("webtoon_viewer")}</HeadingItem>
          <TapZonesItems
            selected={store.navigationModeWebtoon}
            onSelect={(v) => set("navigationModeWebtoon", v)}
            invert={store.webtoonNavInverted}
            onInvert={(v) => set("webtoonNavInverted", v)}
          />
          <SliderItem
            label={m("pref_webtoon_side_padding")}
            value={store.webtoonSidePadding}
            min={0}
            max={WEBTOON_PADDING_MAX}
            valueString={`${store.webtoonSidePadding}%`}
            onChange={(v) => set("webtoonSidePadding", v)}
          />
          <CheckboxItem label={m("pref_crop_borders")} checked={store.cropBordersWebtoon} onChange={(v) => set("cropBordersWebtoon", v)} />
          <CheckboxItem label={m("pref_dual_page_split")} checked={store.dualPageSplitWebtoon} onChange={(v) => set("dualPageSplitWebtoon", v)} />
          {store.dualPageSplitWebtoon && (
            <CheckboxItem label={m("pref_dual_page_invert")} checked={store.dualPageInvertWebtoon} onChange={(v) => set("dualPageInvertWebtoon", v)} />
          )}
          <CheckboxItem label={m("pref_page_rotate")} checked={store.dualPageRotateToFitWebtoon} onChange={(v) => set("dualPageRotateToFitWebtoon", v)} />
          {store.dualPageRotateToFitWebtoon && (
            <CheckboxItem
              label={m("pref_page_rotate_invert")}
              checked={store.dualPageRotateToFitInvertWebtoon}
              onChange={(v) => set("dualPageRotateToFitInvertWebtoon", v)}
            />
          )}
          <CheckboxItem label={m("pref_double_tap_zoom")} checked={store.webtoonDoubleTapZoomEnabled} onChange={(v) => set("webtoonDoubleTapZoomEnabled", v)} />
          <CheckboxItem label={m("pref_webtoon_disable_zoom_out")} checked={store.webtoonDisableZoomOut} onChange={(v) => set("webtoonDisableZoomOut", v)} />
        </>
      ) : (
        <>
          <HeadingItem>{m("pager_viewer")}</HeadingItem>
          <TapZonesItems
            selected={store.navigationModePager}
            onSelect={(v) => set("navigationModePager", v)}
            invert={store.pagerNavInverted}
            onInvert={(v) => set("pagerNavInverted", v)}
          />
          <ChipRow label={m("pref_image_scale_type")}>
            {SCALE_TYPES.map((label, i) => (
              <FilterChip key={label} selected={store.imageScaleType === i + 1} onClick={() => set("imageScaleType", i + 1)}>
                {m(label)}
              </FilterChip>
            ))}
          </ChipRow>
          <ChipRow label={m("pref_zoom_start")}>
            {ZOOM_STARTS.map((label, i) => (
              <FilterChip key={label} selected={store.zoomStart === i + 1} onClick={() => set("zoomStart", i + 1)}>
                {m(label)}
              </FilterChip>
            ))}
          </ChipRow>
          <CheckboxItem label={m("pref_crop_borders")} checked={store.cropBorders} onChange={(v) => set("cropBorders", v)} />
          <CheckboxItem label={m("pref_landscape_zoom")} checked={store.landscapeZoom} onChange={(v) => set("landscapeZoom", v)} />
          <CheckboxItem label={m("pref_navigate_pan")} checked={store.navigateToPan} onChange={(v) => set("navigateToPan", v)} />
          <CheckboxItem label={m("pref_dual_page_split")} checked={store.dualPageSplitPaged} onChange={(v) => set("dualPageSplitPaged", v)} />
          {store.dualPageSplitPaged && (
            <CheckboxItem label={m("pref_dual_page_invert")} checked={store.dualPageInvertPaged} onChange={(v) => set("dualPageInvertPaged", v)} />
          )}
          <CheckboxItem label={m("pref_page_rotate")} checked={store.dualPageRotateToFit} onChange={(v) => set("dualPageRotateToFit", v)} />
          {store.dualPageRotateToFit && (
            <CheckboxItem
              label={m("pref_page_rotate_invert")}
              checked={store.dualPageRotateToFitInvert}
              onChange={(v) => set("dualPageRotateToFitInvert", v)}
            />
          )}
        </>
      )}
    </>
  );
}

const THEMES: { value: ReaderBackground; label: "black_background" | "gray_background" | "white_background" | "automatic_background" }[] = [
  { value: "black", label: "black_background" },
  { value: "gray", label: "gray_background" },
  { value: "white", label: "white_background" },
  { value: "automatic", label: "automatic_background" },
];

function GeneralPage() {
  const { m, mp } = useM();
  const { store, set } = usePrefs();
  return (
    <>
      <ChipRow label={m("pref_reader_theme")}>
        {THEMES.map(({ value, label }) => (
          <FilterChip key={value} selected={store.readerBackground === value} onClick={() => set("readerBackground", value)}>
            {m(label)}
          </FilterChip>
        ))}
      </ChipRow>
      <CheckboxItem label={m("pref_show_page_number")} checked={store.showPageNumber} onChange={(v) => set("showPageNumber", v)} />
      <ChipRow label={m("pref_vertical_navigator")}>
        {READING_MODES.map(({ mode, label }) => {
          const on = store.verticalNavigator.includes(mode);
          return (
            <FilterChip
              key={mode}
              selected={on}
              onClick={() => set("verticalNavigator", on ? store.verticalNavigator.filter((x) => x !== mode) : [...store.verticalNavigator, mode])}
            >
              {m(label)}
            </FilterChip>
          );
        })}
      </ChipRow>
      {store.verticalNavigator.length > 0 && (
        <>
          <CheckboxItem
            label={m("pref_webtoon_vertical_navigator_on_left")}
            checked={store.verticalNavigatorOnLeft}
            onChange={(v) => set("verticalNavigatorOnLeft", v)}
          />
          <SliderItem
            label={m("pref_vertical_navigator_height")}
            value={store.verticalNavigatorHeight}
            min={65}
            max={100}
            step={5}
            valueString={`${store.verticalNavigatorHeight}%`}
            onChange={(v) => set("verticalNavigatorHeight", v)}
          />
        </>
      )}
      <CheckboxItem
        label={m("pref_fullscreen")}
        checked={store.readerFullscreen}
        onChange={(v) => set("readerFullscreen", v)}
      />
      <CheckboxItem
        label={m("pref_always_show_chapter_transition")}
        checked={store.alwaysShowChapterTransition}
        onChange={(v) => set("alwaysShowChapterTransition", v)}
      />
      <CheckboxItem label={m("pref_page_transitions")} checked={store.pageTransitions} onChange={(v) => set("pageTransitions", v)} />
      <CheckboxItem label={m("pref_flash_page")} checked={store.flashOnPageChange} onChange={(v) => set("flashOnPageChange", v)} />
      {store.flashOnPageChange && (
        <>
          <SliderItem
            label={m("pref_flash_duration")}
            value={store.flashDurationMillis / MILLI_CONVERSION}
            min={1}
            max={15}
            valueString={m("pref_flash_duration_summary", store.flashDurationMillis)}
            onChange={(v) => set("flashDurationMillis", v * MILLI_CONVERSION)}
          />
          <SliderItem
            label={m("pref_flash_page_interval")}
            value={store.flashPageInterval}
            min={1}
            max={10}
            valueString={mp("pref_pages", store.flashPageInterval, store.flashPageInterval)}
            onChange={(v) => set("flashPageInterval", v)}
          />
          <ChipRow label={m("pref_flash_with")}>
            {FLASH_COLORS.map(({ value, label }) => (
              <FilterChip key={value} selected={store.flashColor === value} onClick={() => set("flashColor", value)}>
                {m(label)}
              </FilterChip>
            ))}
          </ChipRow>
        </>
      )}
    </>
  );
}

function ColorFilterPage() {
  const { m } = useM();
  const { store, set } = usePrefs();
  const c = argb(store.colorFilterValue);
  const channel = (ch: "r" | "g" | "b" | "a", label: "color_filter_r_value" | "color_filter_g_value" | "color_filter_b_value" | "color_filter_a_value") => (
    <SliderItem
      label={m(label)}
      value={c[ch]}
      min={0}
      max={255}
      onChange={(v) => set("colorFilterValue", withChannel(useAppStore.getState().colorFilterValue, ch, v))}
    />
  );
  return (
    <>
      <CheckboxItem label={m("pref_custom_brightness")} checked={store.customBrightness} onChange={(v) => set("customBrightness", v)} />
      {store.customBrightness && (
        <SliderItem
          label={m("pref_custom_brightness")}
          value={store.customBrightnessValue}
          min={-75}
          max={100}
          onChange={(v) => set("customBrightnessValue", v)}
        />
      )}
      <CheckboxItem label={m("pref_custom_color_filter")} checked={store.colorFilter} onChange={(v) => set("colorFilter", v)} />
      {store.colorFilter && (
        <>
          {channel("r", "color_filter_r_value")}
          {channel("g", "color_filter_g_value")}
          {channel("b", "color_filter_b_value")}
          {channel("a", "color_filter_a_value")}
          <ChipRow label={m("pref_color_filter_mode")}>
            {COLOR_FILTER_MODES.map(({ label }, i) => (
              <FilterChip key={label} selected={store.colorFilterMode === i} onClick={() => set("colorFilterMode", i)}>
                {m(label)}
              </FilterChip>
            ))}
          </ChipRow>
        </>
      )}
      <CheckboxItem label={m("pref_grayscale")} checked={store.grayscale} onChange={(v) => set("grayscale", v)} />
      <CheckboxItem label={m("pref_inverted_colors")} checked={store.invertedColors} onChange={(v) => set("invertedColors", v)} />
    </>
  );
}

/**
 * ReaderSettingsDialog: Reading mode, General and Custom filter tabs. On the filter tab the sheet
 * stops dimming the page and the reader hides its bars, so the effect is visible while editing.
 */
export function ReaderSettingsSheet({
  mangaId,
  mode,
  onClose,
  onFilterTab,
}: {
  mangaId: number;
  mode: ReaderMode;
  onClose: () => void;
  onFilterTab: (active: boolean) => void;
}) {
  const { m } = useM();
  const [tab, setTab] = useState(0);
  const tabs = [m("pref_category_reading_mode"), m("pref_category_general"), m("custom_filter")];
  useEffect(() => {
    onFilterTab(tab === 2);
  }, [tab, onFilterTab]);
  useEffect(() => () => onFilterTab(false), [onFilterTab]);
  return (
    <Sheet onClose={onClose} dim={tab !== 2} className="max-h-[75%]">
      <div className="flex shrink-0 border-b border-m-overlay/10 px-4">
        {tabs.map((label, i) => (
          <button
            key={label}
            onClick={() => setTab(i)}
            className={`relative flex-1 px-2 pb-3 pt-2 text-sm font-medium ${tab === i ? "text-m-primary" : "text-m-muted hover:text-m-text"}`}
          >
            {label}
            {tab === i && <span className="absolute inset-x-6 bottom-0 h-[3px] rounded-t-full bg-m-primary" />}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto py-2">
        {tab === 0 && <ReadingModePage mangaId={mangaId} mode={mode} />}
        {tab === 1 && <GeneralPage />}
        {tab === 2 && <ColorFilterPage />}
      </div>
    </Sheet>
  );
}
