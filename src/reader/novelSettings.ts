// How novel chapters look (saved with the app's settings).
export type NovelFont = "sans" | "serif" | "tahoma" | "naskh";
export type NovelTheme = "app" | "black" | "gray" | "sepia" | "white";

/** Only fonts that come with Windows, so nothing is downloaded. */
export const NOVEL_FONTS: Record<NovelFont, { label: string; css: string }> = {
  sans: { label: "Segoe UI", css: '"Segoe UI", system-ui, "Noto Sans Arabic", sans-serif' },
  serif: { label: "Times New Roman", css: '"Times New Roman", "Noto Naskh Arabic", serif' },
  tahoma: { label: "Tahoma", css: 'Tahoma, "Noto Sans Arabic", sans-serif' },
  naskh: { label: "Sakkal Majalla", css: '"Sakkal Majalla", "Traditional Arabic", "Noto Naskh Arabic", "Times New Roman", serif' },
};

export const NOVEL_THEMES: Record<NovelTheme, { bg: string; fg: string }> = {
  app: { bg: "var(--bg)", fg: "var(--on-surface)" },
  black: { bg: "#000000", fg: "#c9c9c9" },
  gray: { bg: "#202125", fg: "#d6d7da" },
  sepia: { bg: "#f4ecd8", fg: "#4a3b28" },
  white: { bg: "#ffffff", fg: "#1f1f1f" },
};

export interface NovelPrefs {
  novelFont: NovelFont;
  /** Pixels. */
  novelFontSize: number;
  novelLineHeight: number;
  /** Widest the text column gets, in pixels. */
  novelWidth: number;
  novelTheme: NovelTheme;
  novelJustify: boolean;
}

export const DEFAULT_NOVEL_PREFS: NovelPrefs = {
  novelFont: "sans",
  novelFontSize: 20,
  novelLineHeight: 1.9,
  novelWidth: 760,
  novelTheme: "app",
  novelJustify: false,
};
