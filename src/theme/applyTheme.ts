import { MIHON_THEMES, type SchemeColors } from "./mihonThemes";

export type ThemeMode = "system" | "light" | "dark";

/** The app's own Dark Teal palette; Mihon's themes are in `MIHON_THEMES`. */
export const DARK_TEAL = "DarkTeal";

const DARK_TEAL_COLORS: { dark: SchemeColors; light: SchemeColors } = {
  dark: {
    primary: "#4FD8EB",
    onPrimary: "#00363D",
    secondaryContainer: "#18544E",
    background: "#111414",
    surfaceContainer: "#1A1F1F",
    surfaceContainerHigh: "#202626",
    surfaceContainerHighest: "#283131",
    onSurface: "#E1E3E3",
    onSurfaceVariant: "#899391",
    error: "#F28B82",
  },
  light: MIHON_THEMES.TealTurqoise?.light ?? {},
};

/** Theme ids in Mihon's order, each with the Mihon string key of its name. */
export const THEME_OPTIONS: { id: string; label: string }[] = [
  { id: DARK_TEAL, label: "Dark Teal" },
  { id: "Tachiyomi", label: "label_default" },
  { id: "Catppuccin", label: "theme_catppuccin" },
  { id: "GreenApple", label: "theme_greenapple" },
  { id: "Lavender", label: "theme_lavender" },
  { id: "MidnightDusk", label: "theme_midnightdusk" },
  { id: "Monochrome", label: "theme_monochrome" },
  { id: "Nord", label: "theme_nord" },
  { id: "Strawberry", label: "theme_strawberrydaiquiri" },
  { id: "Tako", label: "theme_tako" },
  { id: "TealTurqoise", label: "theme_tealturquoise" },
  { id: "TidalWave", label: "theme_tidalwave" },
  { id: "TokyoNight", label: "theme_tokyonight" },
  { id: "YinYang", label: "theme_yinyang" },
  { id: "Yotsuba", label: "theme_yotsuba" },
];

export function themeColors(id: string, dark: boolean): SchemeColors {
  const set = id === DARK_TEAL ? DARK_TEAL_COLORS : (MIHON_THEMES[id] ?? DARK_TEAL_COLORS);
  const base = dark ? DARK_TEAL_COLORS.dark : DARK_TEAL_COLORS.light;
  return { ...base, ...(dark ? set.dark : set.light) };
}

export function isDarkMode(mode: ThemeMode): boolean {
  if (mode === "system") return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true;
  return mode === "dark";
}

export function applyTheme(id: string, mode: ThemeMode, pureBlack: boolean) {
  const dark = isDarkMode(mode);
  const c = themeColors(id, dark);
  const black = dark && pureBlack;
  const vars: Record<string, string | undefined> = {
    "--bg": black ? "#000000" : c.background,
    "--surface": black ? "#0C0C0C" : c.surfaceContainer,
    "--surface-high": black ? "#141414" : c.surfaceContainerHigh,
    "--surface-highest": black ? "#1E1E1E" : c.surfaceContainerHighest,
    "--primary": c.primary,
    "--primary-alt": c.primary,
    "--on-primary": c.onPrimary,
    "--pill-bg": c.secondaryContainer,
    "--error": c.error ?? (dark ? "#FFB4AB" : "#BA1A1A"),
    "--on-surface": c.onSurface,
    "--on-surface-muted": c.onSurfaceVariant,
    "--overlay": dark ? "#FFFFFF" : "#000000",
  };
  const root = document.documentElement.style;
  for (const [k, v] of Object.entries(vars)) if (v) root.setProperty(k, v);
  root.setProperty("color-scheme", dark ? "dark" : "light");
}
