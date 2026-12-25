// How novel chapters look. A look can be saved as a named set, and used for one novel only.

export type NovelAlign = "start" | "justify" | "center";
export type ImageFit = "cover" | "contain" | "tile";

export interface NovelStyle {
  /** An id from `NOVEL_FONTS`, or `file:` and the name of a font the user added. */
  font: string;
  /** Pixels. */
  fontSize: number;
  bold: boolean;
  lineHeight: number;
  /** Space after a paragraph, in ems. */
  paragraphGap: number;
  /** Widest the text column gets, in pixels. */
  width: number;
  align: NovelAlign;
  /** `app` for the app's own colours, or `#rrggbb`. */
  background: string;
  /** `null`: one that suits the background. */
  color: string | null;
  /** `null`: same as the text. */
  titleColor: string | null;
  /** A picture the user added, behind the text. */
  image: string | null;
  imageFit: ImageFit;
  /** Percent of the background colour laid over the picture. */
  imageDim: number;
  /** Pixels. */
  imageBlur: number;
}

/** A saved look. */
export interface NovelSet {
  id: string;
  name: string;
  style: NovelStyle;
}

/** The look in use, and the set it came from. */
export interface NovelLook {
  style: NovelStyle;
  setId: string | null;
}

export interface NovelPrefs {
  novelLook: NovelLook;
  /** Novels with a look of their own, by entry id. */
  novelLooks: Record<number, NovelLook>;
  novelSets: NovelSet[];
}

export const DEFAULT_NOVEL_STYLE: NovelStyle = {
  font: "sans",
  fontSize: 20,
  bold: false,
  lineHeight: 1.9,
  paragraphGap: 1,
  width: 760,
  align: "start",
  background: "app",
  color: null,
  titleColor: null,
  image: null,
  imageFit: "cover",
  imageDim: 65,
  imageBlur: 0,
};

export const DEFAULT_NOVEL_PREFS: NovelPrefs = {
  novelLook: { style: DEFAULT_NOVEL_STYLE, setId: null },
  novelLooks: {},
  novelSets: [],
};

/** Fills what saved looks from other versions don't have. */
export function readNovelPrefs(saved: Partial<NovelPrefs>): NovelPrefs {
  const look = (l: Partial<NovelLook> | undefined): NovelLook => ({
    style: { ...DEFAULT_NOVEL_STYLE, ...l?.style },
    setId: l?.setId ?? null,
  });
  return {
    novelLook: look(saved.novelLook),
    novelLooks: Object.fromEntries(Object.entries(saved.novelLooks ?? {}).map(([id, l]) => [id, look(l)])),
    novelSets: (Array.isArray(saved.novelSets) ? saved.novelSets : []).map((s) => ({ ...s, style: look(s).style })),
  };
}

// ---------- colours ----------

export const NOVEL_THEMES: { background: string; color: string }[] = [
  { background: "app", color: "var(--on-surface)" },
  { background: "#000000", color: "#c9c9c9" },
  { background: "#202125", color: "#d6d7da" },
  { background: "#1b2430", color: "#cfd8e3" },
  { background: "#101a33", color: "#cbd5f0" },
  { background: "#12241c", color: "#c8dccf" },
  { background: "#0f2a2e", color: "#c4dcdf" },
  { background: "#2a1a33", color: "#dccfe6" },
  { background: "#301419", color: "#ecd2d5" },
  { background: "#2b211a", color: "#e2d3c4" },
  { background: "#ffffff", color: "#1f1f1f" },
  { background: "#f2f2f2", color: "#2a2a2a" },
  { background: "#f4ecd8", color: "#4a3b28" },
  { background: "#e8d9b5", color: "#3f3220" },
  { background: "#fbe9dd", color: "#4d3427" },
  { background: "#fae6ea", color: "#4b2a33" },
  { background: "#ebe4f7", color: "#352b4a" },
  { background: "#e1ecf7", color: "#22344a" },
  { background: "#e0f0e4", color: "#23402c" },
  { background: "#dcefec", color: "#1f3f3b" },
];

export const TEXT_COLORS = [
  "#ffffff", "#e8e6e3", "#c9c9c9", "#ffe8b0", "#ffcf8a", "#f5b5b5", "#c4e8c2", "#a9dcf5", "#cdbcf5",
  "#000000", "#333333", "#4a3b28", "#6b1f1f", "#1f4a2c", "#1d3557", "#432a63",
];

/** Colours of a look as CSS. */
export function novelColors(style: NovelStyle): { background: string; color: string; title: string } {
  const theme = NOVEL_THEMES.find((t) => t.background === style.background);
  const color = style.color ?? theme?.color ?? (isLight(style.background) ? "#1f1f1f" : "#dcdcdc");
  return {
    background: style.background === "app" ? "var(--bg)" : style.background,
    color,
    title: style.titleColor ?? color,
  };
}

function isLight(hex: string): boolean {
  const n = parseInt(hex.slice(1), 16);
  return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 140;
}

// ---------- fonts ----------

interface FontChoice {
  label: string;
  /** Font families, first choice first. */
  css: string;
  arabic: boolean;
  /** Folder of the font in @fontsource; without one it's a font that comes with Windows. */
  bundled?: string;
}

const NASKH = '"Noto Naskh Arabic Reader", "Sakkal Majalla", serif';
const KUFI = '"Segoe UI", "Noto Sans Arabic", sans-serif';
const family = (label: string) => `${label} Reader`;
const own = (label: string, bundled: string, arabic: boolean, fallback: string): FontChoice => ({
  label,
  css: `"${family(label)}", ${fallback}`,
  arabic,
  bundled,
});

export const NOVEL_FONTS: Record<string, FontChoice> = {
  sans: { label: "Segoe UI", css: '"Segoe UI", system-ui, "Noto Sans Arabic", sans-serif', arabic: true },
  naskh: { label: "Sakkal Majalla", css: `"Sakkal Majalla", ${NASKH}`, arabic: true },
  tahoma: { label: "Tahoma", css: `Tahoma, ${KUFI}`, arabic: true },
  arial: { label: "Arial", css: `Arial, ${KUFI}`, arabic: true },
  serif: { label: "Times New Roman", css: '"Times New Roman", serif', arabic: true },
  amiri: own("Amiri", "amiri", true, NASKH),
  "noto-naskh": own("Noto Naskh Arabic", "noto-naskh-arabic", true, NASKH),
  scheherazade: own("Scheherazade New", "scheherazade-new", true, NASKH),
  lateef: own("Lateef", "lateef", true, NASKH),
  ruqaa: own("Aref Ruqaa", "aref-ruqaa", true, NASKH),
  markazi: own("Markazi Text", "markazi-text", true, NASKH),
  cairo: own("Cairo", "cairo", true, KUFI),
  tajawal: own("Tajawal", "tajawal", true, KUFI),
  almarai: own("Almarai", "almarai", true, KUFI),
  "plex-arabic": own("IBM Plex Sans Arabic", "ibm-plex-sans-arabic", true, KUFI),
  messiri: own("El Messiri", "el-messiri", true, KUFI),
  "reem-kufi": own("Reem Kufi", "reem-kufi", true, KUFI),
  vazirmatn: own("Vazirmatn", "vazirmatn", true, KUFI),
  literata: own("Literata", "literata", false, NASKH),
  merriweather: own("Merriweather", "merriweather", false, NASKH),
  lora: own("Lora", "lora", false, NASKH),
  garamond: own("EB Garamond", "eb-garamond", false, NASKH),
  bitter: own("Bitter", "bitter", false, NASKH),
  crimson: own("Crimson Pro", "crimson-pro", false, NASKH),
  georgia: { label: "Georgia", css: `Georgia, ${NASKH}`, arabic: false },
  verdana: { label: "Verdana", css: `Verdana, ${KUFI}`, arabic: false },
  comic: { label: "Comic Sans MS", css: `"Comic Sans MS", ${KUFI}`, arabic: false },
  atkinson: own("Atkinson Hyperlegible", "atkinson-hyperlegible", false, KUFI),
  dyslexic: own("OpenDyslexic", "opendyslexic", false, KUFI),
};

export const FILE_FONT = "file:";
/** Font family of a font the user added: unlike its file name, always plain. */
export const fileFontFamily = (file: string) => `user-${file.split(".").at(-2)}`;

export const novelFontCss = (font: string) =>
  font.startsWith(FILE_FONT)
    ? `"${fileFontFamily(font.slice(FILE_FONT.length))}", ${KUFI}`
    : (NOVEL_FONTS[font] ?? NOVEL_FONTS.sans).css;

const FILES = import.meta.glob<string>(
  "/node_modules/@fontsource/*/files/*-{arabic,latin}-{400,700}-normal.woff2",
  { eager: true, query: "?url", import: "default" },
);
/** The characters in each file, so only the needed ones are read (from @fontsource's unicode.json). */
const RANGES: Record<string, string> = {
  arabic: "U+0600-06FF,U+0750-077F,U+0870-08FF,U+200C-200E,U+2010-2011,U+204F,U+2E41,U+FB50-FDFF,U+FE70-FEFC",
  latin:
    "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-200B,U+200F,U+2011-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD",
};

let registered = false;
/** Makes the fonts that come with the app usable. Each file loads when text first needs it. */
export function registerNovelFonts() {
  if (registered) return;
  registered = true;
  for (const { label, bundled } of Object.values(NOVEL_FONTS)) {
    if (!bundled) continue;
    for (const script of Object.keys(RANGES)) {
      for (const weight of ["400", "700"]) {
        const url = FILES[`/node_modules/@fontsource/${bundled}/files/${bundled}-${script}-${weight}-normal.woff2`];
        if (!url) continue;
        document.fonts.add(
          new FontFace(family(label), `url("${url}")`, { weight, unicodeRange: RANGES[script], display: "swap" }),
        );
      }
    }
  }
}

const userFonts = new Set<string>();
/** The same for a font the user added; `url` leads to its file. */
export function registerUserFont(file: string, url: string) {
  if (userFonts.has(file)) return;
  userFonts.add(file);
  document.fonts.add(new FontFace(fileFontFamily(file), `url("${url}")`, { display: "swap" }));
}

// ---------- looks and sets ----------

const sameStyle = (a: NovelStyle, b: NovelStyle) =>
  (Object.keys(DEFAULT_NOVEL_STYLE) as (keyof NovelStyle)[]).every((k) => a[k] === b[k]);

/** Every look and set with its style changed by `change`. */
function mapStyles(p: NovelPrefs, change: (s: NovelStyle) => NovelStyle): NovelPrefs {
  return {
    novelLook: { ...p.novelLook, style: change(p.novelLook.style) },
    novelLooks: Object.fromEntries(Object.entries(p.novelLooks).map(([id, l]) => [id, { ...l, style: change(l.style) }])),
    novelSets: p.novelSets.map((s) => ({ ...s, style: change(s.style) })),
  };
}

function mapLooks(p: NovelPrefs, change: (l: NovelLook) => NovelLook): Pick<NovelPrefs, "novelLook" | "novelLooks"> {
  return {
    novelLook: change(p.novelLook),
    novelLooks: Object.fromEntries(Object.entries(p.novelLooks).map(([id, l]) => [id, change(l)])),
  };
}

export const lookOf = (p: NovelPrefs, mangaId: number): NovelLook => p.novelLooks[mangaId] ?? p.novelLook;

/** Gives this novel a look: its own if it has one, otherwise the one all novels share. */
export const withLook = (p: NovelPrefs, mangaId: number, look: NovelLook): Partial<NovelPrefs> =>
  p.novelLooks[mangaId] ? { novelLooks: { ...p.novelLooks, [mangaId]: look } } : { novelLook: look };

/** Starts or ends this novel's own look. */
export function withOwnLook(p: NovelPrefs, mangaId: number, own: boolean): Partial<NovelPrefs> {
  if (own) return { novelLooks: { ...p.novelLooks, [mangaId]: lookOf(p, mangaId) } };
  const { [mangaId]: _gone, ...novelLooks } = p.novelLooks;
  return { novelLooks };
}

export const isEdited = (look: NovelLook, set: NovelSet) => !sameStyle(look.style, set.style);

export const addSet = (p: NovelPrefs, mangaId: number, name: string): Partial<NovelPrefs> => {
  const set: NovelSet = { id: crypto.randomUUID(), name, style: lookOf(p, mangaId).style };
  return { novelSets: [...p.novelSets, set], ...withLook(p, mangaId, { style: set.style, setId: set.id }) };
};

/** Saves this novel's look into its set. Other novels that use the set as it was follow. */
export function updateSet(p: NovelPrefs, mangaId: number): Partial<NovelPrefs> {
  const { style, setId } = lookOf(p, mangaId);
  const old = p.novelSets.find((s) => s.id === setId);
  if (!old) return {};
  return {
    novelSets: p.novelSets.map((s) => (s === old ? { ...s, style } : s)),
    ...mapLooks(p, (l) => (l.setId === setId && !isEdited(l, old) ? { ...l, style } : l)),
  };
}

export const renameSet = (p: NovelPrefs, id: string, name: string): Partial<NovelPrefs> => ({
  novelSets: p.novelSets.map((s) => (s.id === id ? { ...s, name } : s)),
});

export const deleteSet = (p: NovelPrefs, id: string): Partial<NovelPrefs> => ({
  novelSets: p.novelSets.filter((s) => s.id !== id),
  ...mapLooks(p, (l) => (l.setId === id ? { ...l, setId: null } : l)),
});

/** After a picture or font file is deleted: nothing refers to it any more. */
export const withoutFile = (p: NovelPrefs, file: string): NovelPrefs =>
  mapStyles(p, (s) => ({
    ...s,
    image: s.image === file ? null : s.image,
    font: s.font === FILE_FONT + file ? DEFAULT_NOVEL_STYLE.font : s.font,
  }));

/** Names of the sets that use a picture or font file. */
export const setsUsing = (p: NovelPrefs, file: string) =>
  p.novelSets.filter((s) => s.style.image === file || s.style.font === FILE_FONT + file).map((s) => s.name);
