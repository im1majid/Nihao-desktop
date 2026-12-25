// The novel reader's design panel: text, colours, background picture, and saved sets of all of it.
import { Check, ImagePlus, Loader2, Minus, Pencil, Plus, RotateCcw, Save, Trash2, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import Switch from "../Switch";
import { localizeError } from "../../lib/errors";
import { api, getAssetUrl } from "../../lib/tauri";
import {
  DEFAULT_NOVEL_STYLE,
  FILE_FONT,
  NOVEL_FONTS,
  NOVEL_THEMES,
  TEXT_COLORS,
  addSet,
  deleteSet,
  fileFontFamily,
  isEdited,
  lookOf,
  novelColors,
  renameSet,
  setsUsing,
  updateSet,
  withLook,
  withOwnLook,
  withoutFile,
  type ImageFit,
  type NovelAlign,
  type NovelPrefs,
  type NovelStyle,
} from "../../reader/novelSettings";
import { useAppStore, useT } from "../../store/useAppStore";
import type { ReaderAsset } from "../../types/manga";
import Slider from "./Slider";

type Tab = "text" | "colors" | "sets";

const chip = (active: boolean) =>
  `rounded-full px-3 py-1.5 text-xs font-medium ${active ? "bg-m-pill text-m-primary" : "bg-m-highest text-m-muted hover:text-m-text"}`;

function Heading({ children }: { children: ReactNode }) {
  return <p className="pb-2 pt-4 text-xs font-semibold text-m-primary">{children}</p>;
}

function Stepper({ label, value, step, min, max, show, onChange }: {
  label: string;
  value: number;
  step: number;
  min: number;
  max: number;
  show?: (v: number) => string;
  onChange: (v: number) => void;
}) {
  const btn = "rounded-full bg-m-highest p-1.5 text-m-text hover:text-m-primary disabled:opacity-30";
  // Tenths add up to fractions like 1.9000000000000001.
  const at = (v: number) => Math.min(max, Math.max(min, Math.round(v * 10) / 10));
  return (
    <div className="flex items-center gap-3 py-1.5">
      <span className="flex-1 text-sm text-m-text">{label}</span>
      <button className={btn} onClick={() => onChange(at(value - step))} disabled={value <= min} aria-label={`${label} -`}>
        <Minus className="size-4" />
      </button>
      <span className="w-12 text-center text-sm text-m-muted" dir="ltr">
        {show ? show(value) : value}
      </span>
      <button className={btn} onClick={() => onChange(at(value + step))} disabled={value >= max} aria-label={`${label} +`}>
        <Plus className="size-4" />
      </button>
    </div>
  );
}

/** Any colour, next to the ready ones. */
function CustomColor({ value, active, label, onChange }: { value: string; active: boolean; label: string; onChange: (hex: string) => void }) {
  return (
    <label
      title={label}
      className={`relative flex size-9 cursor-pointer items-center justify-center rounded-full border-2 ${active ? "border-m-primary" : "border-m-overlay/20"}`}
      style={{ background: "conic-gradient(#f44, #fd4, #4d6, #4cf, #64f, #f4a, #f44)" }}
    >
      <Plus className="size-4 text-white drop-shadow-[0_0_2px_#000]" />
      <input
        type="color"
        aria-label={label}
        value={/^#[0-9a-f]{6}$/i.test(value) ? value : "#808080"}
        onChange={(e) => onChange(e.target.value)}
        className="absolute inset-0 size-full cursor-pointer opacity-0"
      />
    </label>
  );
}

function ColorRow({ value, auto, autoColor, onChange }: { value: string | null; auto: string; autoColor: string; onChange: (c: string | null) => void }) {
  const t = useT();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button onClick={() => onChange(null)} className={`flex items-center gap-2 ${chip(value === null)}`}>
        <span className="size-3 rounded-full border border-m-overlay/20" style={{ background: autoColor }} /> {auto}
      </button>
      {TEXT_COLORS.map((c) => (
        <button
          key={c}
          onClick={() => onChange(c)}
          aria-label={c}
          title={c}
          className={`size-7 rounded-full border-2 ${value === c ? "border-m-primary" : "border-m-overlay/20"}`}
          style={{ background: c }}
        />
      ))}
      <CustomColor label={t("customColor")} value={value ?? "#808080"} active={!!value && !TEXT_COLORS.includes(value)} onChange={onChange} />
    </div>
  );
}

export default function NovelDesign({ mangaId, assets, onAssets, onClose }: {
  mangaId: number;
  /** The user's own pictures and fonts. */
  assets: ReaderAsset[];
  onAssets: () => Promise<void>;
  onClose: () => void;
}) {
  const t = useT();
  const s = useAppStore();
  const [tab, setTab] = useState<Tab>("text");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The set being named: "new", or the id of the one to rename. */
  const [naming, setNaming] = useState<string | null>(null);
  const [name, setName] = useState("");

  const apply = (change: (p: NovelPrefs) => Partial<NovelPrefs>) => useAppStore.setState((p) => change(p));
  const look = lookOf(s, mangaId);
  const { style } = look;
  const edit = (patch: Partial<NovelStyle>) =>
    apply((p) => {
      const now = lookOf(p, mangaId);
      return withLook(p, mangaId, { ...now, style: { ...now.style, ...patch } });
    });
  const set = s.novelSets.find((x) => x.id === look.setId);
  const edited = !!set && isEdited(look, set);
  const colors = novelColors(style);

  const add = async (kind: ReaderAsset["kind"]) => {
    setAdding(true);
    setError(null);
    try {
      const asset = await api.addReaderAsset(kind);
      if (asset) {
        await onAssets();
        edit(kind === "font" ? { font: FILE_FONT + asset.file } : { image: asset.file });
      }
    } catch (e) {
      setError(localizeError(s.language, e instanceof Error ? e.message : String(e)));
    } finally {
      setAdding(false);
    }
  };
  const removeFile = async (asset: ReaderAsset) => {
    const used = setsUsing(s, asset.file);
    const question = used.length ? t("deleteUsedFileConfirm").replace("{0}", () => used.join("، ")) : t("deleteFileConfirm");
    if (!(await s.askConfirm(question, asset.name))) return;
    try {
      await api.deleteReaderAsset(asset.file);
      apply((p) => withoutFile(p, asset.file));
      await onAssets();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const submitName = () => {
    const wanted = name.trim();
    if (!wanted || !naming) return;
    apply((p) => (naming === "new" ? addSet(p, mangaId, wanted) : renameSet(p, naming, wanted)));
    setNaming(null);
  };

  const nameForm = (
    <form
      className="flex items-center gap-2 py-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        submitName();
      }}
    >
      <input
        autoFocus
        dir="auto"
        value={name}
        maxLength={60}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.stopPropagation();
          setNaming(null);
        }}
        placeholder={t("setNameHint")}
        className="min-w-0 flex-1 rounded-xl border border-m-overlay/10 bg-m-bg px-3 py-2 text-sm text-m-text outline-none select-text focus:border-m-primary"
      />
      <button type="submit" disabled={!name.trim()} aria-label={t("save")} className="rounded-full p-2 text-m-primary hover:bg-m-overlay/10 disabled:opacity-40">
        <Check className="size-5" />
      </button>
      <button type="button" onClick={() => setNaming(null)} aria-label={t("cancel")} className="rounded-full p-2 text-m-muted hover:bg-m-overlay/10">
        <X className="size-5" />
      </button>
    </form>
  );

  const fontButton = (id: string, label: string, css: string) => (
    <button
      key={id}
      onClick={() => edit({ font: id })}
      title={label}
      className={`min-w-0 flex-1 truncate rounded-xl px-3 py-2 text-start text-sm ${style.font === id ? "bg-m-pill text-m-primary" : "bg-m-highest text-m-text hover:text-m-primary"}`}
      style={{ fontFamily: css }}
    >
      {label}
    </button>
  );
  const fonts = (arabic: boolean) => (
    <div className="grid grid-cols-2 gap-1.5">
      {Object.entries(NOVEL_FONTS)
        .filter(([, f]) => f.arabic === arabic)
        .map(([id, f]) => fontButton(id, arabic ? `${f.label} أبجد` : f.label, f.css))}
    </div>
  );
  const userFonts = assets.filter((a) => a.kind === "font");
  const images = assets.filter((a) => a.kind === "image");

  const textTab = (
    <>
      <Stepper label={t("novelFontSize")} value={style.fontSize} step={1} min={12} max={60} onChange={(fontSize) => edit({ fontSize })} />
      <Stepper label={t("novelLineHeight")} value={style.lineHeight} step={0.1} min={1} max={3.5} show={(v) => v.toFixed(1)} onChange={(lineHeight) => edit({ lineHeight })} />
      <Stepper label={t("novelParagraphGap")} value={style.paragraphGap} step={0.2} min={0} max={4} show={(v) => v.toFixed(1)} onChange={(paragraphGap) => edit({ paragraphGap })} />
      <Stepper label={t("novelWidth")} value={style.width} step={60} min={400} max={2200} onChange={(width) => edit({ width })} />
      <div className="flex items-center gap-3 py-1.5">
        <span className="flex-1 text-sm text-m-text">{t("novelBold")}</span>
        <Switch checked={style.bold} onChange={(bold) => edit({ bold })} ariaLabel={t("novelBold")} />
      </div>
      <Heading>{t("novelAlign")}</Heading>
      <div className="flex gap-2">
        {(["start", "justify", "center"] as NovelAlign[]).map((align) => (
          <button key={align} onClick={() => edit({ align })} className={chip(style.align === align)}>
            {t(align === "start" ? "alignStart" : align === "justify" ? "alignJustify" : "alignCenter")}
          </button>
        ))}
      </div>
      <Heading>{t("myFonts")}</Heading>
      <div className="space-y-1.5">
        {userFonts.map((a) => (
          <div key={a.file} className="flex items-center gap-1">
            {fontButton(FILE_FONT + a.file, `${a.name} أبجد`, `"${fileFontFamily(a.file)}"`)}
            <button onClick={() => void removeFile(a)} aria-label={`${t("delete")}: ${a.name}`} className="rounded-full p-2 text-m-muted hover:text-m-error">
              <Trash2 className="size-4" />
            </button>
          </div>
        ))}
        <button
          onClick={() => void add("font")}
          disabled={adding}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-m-overlay/20 py-2 text-xs font-medium text-m-primary hover:bg-m-overlay/5"
        >
          {adding ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} {t("addFont")}
        </button>
      </div>
      <Heading>{t("arabicFonts")}</Heading>
      {fonts(true)}
      <Heading>{t("latinFonts")}</Heading>
      {fonts(false)}
    </>
  );

  const slider = (label: string, value: number, max: number, unit: string, onChange: (v: number) => void) => (
    <div className="py-1.5">
      <div className="flex text-sm text-m-text">
        <span className="flex-1">{label}</span>
        <span className="text-m-muted" dir="ltr">
          {value}
          {unit}
        </span>
      </div>
      <div dir="ltr">
        <Slider label={label} value={value} min={0} max={max} onChange={(v) => onChange(Math.round(v))} />
      </div>
    </div>
  );

  const colorsTab = (
    <>
      <Heading>{t("novelBackground")}</Heading>
      <div className="flex flex-wrap gap-2">
        {NOVEL_THEMES.map((k) => (
          <button
            key={k.background}
            onClick={() => edit({ background: k.background })}
            aria-label={k.background}
            title={k.background === "app" ? t("appColors") : k.background}
            className={`flex size-9 items-center justify-center rounded-full border-2 text-sm ${style.background === k.background ? "border-m-primary" : "border-m-overlay/20"}`}
            style={{ background: k.background === "app" ? "var(--bg)" : k.background, color: k.color }}
          >
            {k.background === "app" ? "A" : "ع"}
          </button>
        ))}
        <CustomColor
          label={t("customColor")}
          value={style.background}
          active={!NOVEL_THEMES.some((k) => k.background === style.background)}
          onChange={(background) => edit({ background })}
        />
      </div>
      <Heading>{t("novelTextColor")}</Heading>
      <ColorRow value={style.color} auto={t("automatic")} autoColor={novelColors({ ...style, color: null }).color} onChange={(color) => edit({ color })} />
      <Heading>{t("novelTitleColor")}</Heading>
      <ColorRow value={style.titleColor} auto={t("sameAsText")} autoColor={colors.color} onChange={(titleColor) => edit({ titleColor })} />

      <Heading>{t("novelImage")}</Heading>
      <div className="grid grid-cols-3 gap-2">
        <button
          onClick={() => edit({ image: null })}
          className={`flex aspect-video items-center justify-center rounded-lg border-2 text-xs ${style.image === null ? "border-m-primary text-m-primary" : "border-m-overlay/20 text-m-muted"}`}
        >
          {t("noImage")}
        </button>
        {images.map((a) => (
          <div key={a.file} className="group relative aspect-video">
            <button
              onClick={() => edit({ image: a.file })}
              title={a.name}
              aria-label={a.name}
              className={`size-full overflow-hidden rounded-lg border-2 ${style.image === a.file ? "border-m-primary" : "border-transparent"}`}
            >
              <img src={getAssetUrl(a.file)} alt="" loading="lazy" className="size-full object-cover" />
            </button>
            <button
              onClick={() => void removeFile(a)}
              aria-label={`${t("delete")}: ${a.name}`}
              className="absolute end-1 top-1 rounded-full bg-black/60 p-1 text-white opacity-0 focus:opacity-100 group-hover:opacity-100"
            >
              <X className="size-3" />
            </button>
          </div>
        ))}
        <button
          onClick={() => void add("image")}
          disabled={adding}
          className="flex aspect-video flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-m-overlay/20 text-xs text-m-primary hover:bg-m-overlay/5"
        >
          {adding ? <Loader2 className="size-5 animate-spin" /> : <ImagePlus className="size-5" />}
          {t("addImage")}
        </button>
      </div>
      {style.image && (
        <div className="pt-3">
          {slider(t("imageDim"), style.imageDim, 100, "%", (imageDim) => edit({ imageDim }))}
          {slider(t("imageBlur"), style.imageBlur, 40, "px", (imageBlur) => edit({ imageBlur }))}
          <div className="flex gap-2 pt-2">
            {(["cover", "contain", "tile"] as ImageFit[]).map((imageFit) => (
              <button key={imageFit} onClick={() => edit({ imageFit })} className={chip(style.imageFit === imageFit)}>
                {t(imageFit === "cover" ? "fitCover" : imageFit === "contain" ? "fitContain" : "fitTile")}
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );

  const setsTab = (
    <>
      <p className="pt-3 text-xs text-m-muted">{t("setsHint")}</p>
      <ul className="space-y-2 pt-3">
        {s.novelSets.map((x) => {
          const c = novelColors(x.style);
          const active = x.id === look.setId;
          return (
            <li key={x.id} className={`rounded-xl border-2 bg-m-highest ${active ? "border-m-primary" : "border-transparent"}`}>
              {naming === x.id ? (
                <div className="px-2">{nameForm}</div>
              ) : (
                <div className="flex items-center pe-1">
                  <button
                    onClick={() => apply((p) => withLook(p, mangaId, { style: x.style, setId: x.id }))}
                    aria-pressed={active}
                    className="flex min-w-0 flex-1 items-center gap-3 p-2 text-start"
                  >
                    <span
                      className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-cover bg-center text-lg"
                      style={{
                        backgroundColor: c.background,
                        backgroundImage: x.style.image ? `url("${getAssetUrl(x.style.image)}")` : undefined,
                        color: c.color,
                      }}
                    >
                      ع
                    </span>
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-m-text" dir="auto">
                      {x.name}
                    </span>
                    {active && !edited && <Check className="size-4 shrink-0 text-m-primary" />}
                  </button>
                  <button
                    onClick={() => (setName(x.name), setNaming(x.id))}
                    aria-label={`${t("rename")}: ${x.name}`}
                    className="rounded-full p-2 text-m-muted hover:text-m-text"
                  >
                    <Pencil className="size-4" />
                  </button>
                  <button
                    onClick={() =>
                      void s
                        .askConfirm(t("deleteSetConfirm").replace("{0}", () => x.name))
                        .then((ok) => ok && apply((p) => deleteSet(p, x.id)))
                    }
                    aria-label={`${t("delete")}: ${x.name}`}
                    className="rounded-full p-2 text-m-muted hover:text-m-error"
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {naming === "new" ? (
        nameForm
      ) : (
        <button
          onClick={() => (setName(""), setNaming("new"))}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-m-primary py-2.5 text-sm font-semibold text-m-on-primary hover:bg-m-primary-alt"
        >
          <Save className="size-4" /> {t("saveAsSet")}
        </button>
      )}
      <button
        onClick={() => apply((p) => withLook(p, mangaId, { style: DEFAULT_NOVEL_STYLE, setId: null }))}
        className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-medium text-m-muted hover:bg-m-overlay/5"
      >
        <RotateCcw className="size-4" /> {t("defaultLook")}
      </button>
    </>
  );

  return (
    <aside className="absolute bottom-0 end-0 top-14 z-30 flex w-96 max-w-full flex-col bg-m-high shadow-2xl" aria-label={t("novelDesign")}>
      <div className="flex shrink-0 items-center border-b border-m-overlay/10 pe-2" role="tablist">
        {([["text", "novelTextTab"], ["colors", "novelColorsTab"], ["sets", "novelSetsTab"]] as const).map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`flex-1 border-b-2 py-3 text-sm font-medium ${tab === id ? "border-m-primary text-m-primary" : "border-transparent text-m-muted hover:text-m-text"}`}
          >
            {t(label)}
          </button>
        ))}
        <button onClick={onClose} aria-label={t("close")} className="rounded-full p-2 text-m-muted hover:bg-m-overlay/10">
          <X className="size-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 pt-2">
        {error && <p className="mt-2 rounded-xl bg-m-error/10 px-3 py-2 text-xs text-m-error">{error}</p>}
        {tab === "text" ? textTab : tab === "colors" ? colorsTab : setsTab}
      </div>

      <div className="shrink-0 border-t border-m-overlay/10 px-4 py-2">
        {set && edited && (
          <div className="flex items-center gap-2 pb-1">
            <span className="min-w-0 flex-1 truncate text-xs text-m-muted">
              {t("setEdited")} <bdi className="text-m-text">{set.name}</bdi>
            </span>
            <button onClick={() => apply((p) => withLook(p, mangaId, { style: set.style, setId: set.id }))} className={chip(false)}>
              {t("undo")}
            </button>
            <button onClick={() => apply((p) => updateSet(p, mangaId))} className={chip(true)}>
              {t("saveToSet")}
            </button>
          </div>
        )}
        <div className="flex items-center gap-3 py-1">
          <div className="min-w-0 flex-1">
            <p className="text-sm text-m-text">{t("onlyThisNovel")}</p>
            <p className="text-xs text-m-muted">{t("onlyThisNovelHint")}</p>
          </div>
          <Switch checked={!!s.novelLooks[mangaId]} onChange={(own) => apply((p) => withOwnLook(p, mangaId, own))} ariaLabel={t("onlyThisNovel")} />
        </div>
      </div>
    </aside>
  );
}
