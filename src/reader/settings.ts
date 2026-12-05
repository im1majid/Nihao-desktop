// Reader settings, mirroring Mihon's ReaderPreferences, ReadingMode, ReaderOrientation and
// ViewerNavigation (_ref/mihon/app/src/main/java/eu/kanade/tachiyomi/ui/reader).
import type { MKey } from "../i18n";
import type { ReaderMode } from "../types/manga";

export const READING_MODES: { mode: ReaderMode; label: MKey }[] = [
  { mode: "ltr", label: "left_to_right_viewer" },
  { mode: "rtl", label: "right_to_left_viewer" },
  { mode: "vertical", label: "vertical_viewer" },
  { mode: "webtoon", label: "webtoon_viewer" },
  { mode: "continuous_vertical", label: "vertical_plus_viewer" },
];

export const isWebtoon = (m: ReaderMode) => m === "webtoon" || m === "continuous_vertical";
export const isVerticalDirection = (m: ReaderMode) => m !== "ltr" && m !== "rtl";

/**
 * Mihon's ReaderOrientation. On the desktop a reader can't turn the screen, so each one rotates the
 * reading canvas instead: the portrait ones keep it upright, the landscape ones turn it a quarter
 * and "Reverse portrait" turns it upside down.
 */
export type ReaderOrientation =
  | "free"
  | "portrait"
  | "landscape"
  | "locked_portrait"
  | "locked_landscape"
  | "reverse_portrait";

export const ORIENTATIONS: { value: ReaderOrientation; label: MKey; rotation: number }[] = [
  { value: "free", label: "rotation_free", rotation: 0 },
  { value: "portrait", label: "rotation_portrait", rotation: 0 },
  { value: "landscape", label: "rotation_landscape", rotation: 90 },
  { value: "locked_portrait", label: "rotation_force_portrait", rotation: 0 },
  { value: "locked_landscape", label: "rotation_force_landscape", rotation: 270 },
  { value: "reverse_portrait", label: "rotation_reverse_portrait", rotation: 180 },
];

export const rotationOf = (o: ReaderOrientation) => ORIENTATIONS.find((x) => x.value === o)?.rotation ?? 0;

/** Per-series overrides (Mihon keeps these in the manga's viewer flags). Missing = Default. */
export interface SeriesReaderFlags {
  mode?: ReaderMode;
  orientation?: ReaderOrientation;
}

export type TappingInvertMode = "none" | "horizontal" | "vertical" | "both";
export const INVERT_MODES: { value: TappingInvertMode; label: MKey }[] = [
  { value: "none", label: "tapping_inverted_none" },
  { value: "horizontal", label: "tapping_inverted_horizontal" },
  { value: "vertical", label: "tapping_inverted_vertical" },
  { value: "both", label: "tapping_inverted_both" },
];

/** ReaderPreferences.TapZones, by index (the stored value). */
export const TAP_ZONES: MKey[] = ["label_default", "l_nav", "kindlish_nav", "edge_nav", "right_and_left_nav", "disabled_nav"];

/** ReaderPreferences.ImageScaleType: stored as index + 1. */
export const SCALE_TYPES: MKey[] = [
  "scale_type_fit_screen",
  "scale_type_stretch",
  "scale_type_fit_width",
  "scale_type_fit_height",
  "scale_type_original_size",
  "scale_type_smart_fit",
];

/** ReaderPreferences.ZoomStart: stored as index + 1. */
export const ZOOM_STARTS: MKey[] = ["zoom_start_automatic", "zoom_start_left", "zoom_start_right", "zoom_start_center"];

export type FlashColor = "black" | "white" | "white_black";
export const FLASH_COLORS: { value: FlashColor; label: MKey }[] = [
  { value: "black", label: "pref_flash_style_black" },
  { value: "white", label: "pref_flash_style_white" },
  { value: "white_black", label: "pref_flash_style_white_black" },
];

/** ColorFilterMode: Default (source over), Multiply, Screen, Overlay, Lighten, Darken. */
export const COLOR_FILTER_MODES: { label: MKey; blend: string }[] = [
  { label: "label_default", blend: "normal" },
  { label: "filter_mode_multiply", blend: "multiply" },
  { label: "filter_mode_screen", blend: "screen" },
  { label: "filter_mode_overlay", blend: "overlay" },
  { label: "filter_mode_lighten", blend: "lighten" },
  { label: "filter_mode_darken", blend: "darken" },
];

/** color_filter_value is an ARGB int, as in Mihon. */
export const argb = (v: number) => ({
  a: (v >>> 24) & 0xff,
  r: (v >>> 16) & 0xff,
  g: (v >>> 8) & 0xff,
  b: v & 0xff,
});
export const withChannel = (v: number, channel: "a" | "r" | "g" | "b", value: number) => {
  const shift = { a: 24, r: 16, g: 8, b: 0 }[channel];
  return ((v & ~(0xff << shift)) | ((value & 0xff) << shift)) >>> 0;
};

export const WEBTOON_PADDING_MAX = 25;
export const MILLI_CONVERSION = 100;

// ---------------------------------------------------------------------------
// Tap zones (ViewerNavigation)
// ---------------------------------------------------------------------------

export type NavAction = "menu" | "forward" | "backward";
type Region = { l: number; t: number; r: number; b: number; type: "prev" | "next" | "left" | "right" };

const L_NAV: Region[] = [
  { l: 0, t: 0.33, r: 0.33, b: 0.66, type: "prev" },
  { l: 0, t: 0, r: 1, b: 0.33, type: "prev" },
  { l: 0.66, t: 0.33, r: 1, b: 0.66, type: "next" },
  { l: 0, t: 0.66, r: 1, b: 1, type: "next" },
];
const KINDLISH_NAV: Region[] = [
  { l: 0.33, t: 0.33, r: 1, b: 1, type: "next" },
  { l: 0, t: 0.33, r: 0.33, b: 1, type: "prev" },
];
const EDGE_NAV: Region[] = [
  { l: 0, t: 0, r: 0.33, b: 1, type: "next" },
  { l: 0.33, t: 0.66, r: 0.66, b: 1, type: "prev" },
  { l: 0.66, t: 0, r: 1, b: 1, type: "next" },
];
const RIGHT_AND_LEFT_NAV: Region[] = [
  { l: 0, t: 0, r: 0.33, b: 1, type: "left" },
  { l: 0.66, t: 0, r: 1, b: 1, type: "right" },
];

/**
 * What a tap at (x, y), given as fractions of the viewer, does. `zone` is the stored tap zones
 * index; Default is L shaped for vertical viewers and Right and Left for horizontal ones.
 */
export function tapAction(mode: ReaderMode, zone: number, invert: TappingInvertMode, x: number, y: number): NavAction {
  const regions =
    zone === 5
      ? []
      : zone === 1
        ? L_NAV
        : zone === 2
          ? KINDLISH_NAV
          : zone === 3
            ? EDGE_NAV
            : zone === 4
              ? RIGHT_AND_LEFT_NAV
              : isVerticalDirection(mode)
                ? L_NAV
                : RIGHT_AND_LEFT_NAV;
  const h = invert === "horizontal" || invert === "both";
  const v = invert === "vertical" || invert === "both";
  const reversed = mode === "rtl";
  for (const reg of regions) {
    const l = h ? 1 - reg.r : reg.l;
    const r = h ? 1 - reg.l : reg.r;
    const t = v ? 1 - reg.b : reg.t;
    const b = v ? 1 - reg.t : reg.b;
    if (x >= l && x <= r && y >= t && y <= b) {
      switch (reg.type) {
        case "next":
          return "forward";
        case "prev":
          return "backward";
        case "right":
          return reversed ? "backward" : "forward";
        case "left":
          return reversed ? "forward" : "backward";
      }
    }
  }
  return "menu";
}
