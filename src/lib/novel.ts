// Novels: entries from LNReader plugins, whose chapters are text instead of pages.
import type { Page } from "../types/manga";
import { api } from "./tauri";

/** The two halves of the app: entries with pages, and entries with text. */
export type ContentKind = "comics" | "novels";

const NOVEL_PREFIX = "ln:";
export const isNovelSource = (sourceId: string | undefined) => !!sourceId?.startsWith(NOVEL_PREFIX);
export const kindOf = (sourceId: string): ContentKind => (isNovelSource(sourceId) ? "novels" : "comics");

/** A chapter's position is a percentage, kept as the page of a 101-page chapter (see novel/mod.rs). */
export const novelPages = (chapterId: number): Page[] =>
  Array.from({ length: 101 }, (_, index) => ({ index, chapterId, filename: "" }));

/** Texts of recently opened or preloaded chapters. */
const texts = new Map<number, Promise<string>>();
const TEXT_CACHE_SIZE = 8;

export function loadChapterText(chapterId: number): Promise<string> {
  const hit = texts.get(chapterId);
  if (hit) return hit;
  const p = api.getChapterText(chapterId);
  texts.set(chapterId, p);
  p.catch(() => texts.delete(chapterId));
  while (texts.size > TEXT_CACHE_SIZE) texts.delete(texts.keys().next().value!);
  return p;
}

// ---------- cleaning ----------

const KEEP = new Set(
  ("P BR DIV SPAN H1 H2 H3 H4 H5 H6 B STRONG I EM U S SUB SUP SMALL CENTER BLOCKQUOTE UL OL LI HR PRE CODE " +
    "TABLE THEAD TBODY TFOOT TR TD TH RUBY RT RP FIGURE FIGCAPTION SECTION ARTICLE").split(" "),
);
/** Removed with everything inside; anything else unknown only loses its tag. */
const DROP = new Set(
  ("SCRIPT STYLE NOSCRIPT TEMPLATE IFRAME FRAME OBJECT EMBED LINK META BASE TITLE SVG MATH FORM INPUT BUTTON SELECT " +
    "TEXTAREA VIDEO AUDIO CANVAS").split(" "),
);
const HIDDEN = /display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?![.\d])/i;

function copyInto(from: Node, to: Node) {
  for (const node of Array.from(from.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      to.appendChild(document.createTextNode(node.nodeValue ?? ""));
      continue;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) continue;
    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    // Sites hide junk text inside chapters to spoil copies.
    if (DROP.has(tag) || el.hasAttribute("hidden") || HIDDEN.test(el.getAttribute("style") ?? "")) continue;
    if (tag === "IMG") {
      const src = el.getAttribute("src") ?? "";
      const lazy = el.getAttribute("data-src") ?? el.getAttribute("data-lazy-src") ?? "";
      const url = [src, lazy].map((u) => (u.startsWith("//") ? `https:${u}` : u)).find((u) => /^(https?:\/\/|data:image\/)/i.test(u));
      if (url) {
        const img = document.createElement("img");
        img.src = url;
        img.alt = el.getAttribute("alt") ?? "";
        img.loading = "lazy";
        img.referrerPolicy = "no-referrer";
        to.appendChild(img);
      }
      continue;
    }
    if (KEEP.has(tag)) {
      const clean = document.createElement(tag);
      for (const name of ["colspan", "rowspan"]) {
        const v = el.getAttribute(name);
        if (v && /^\d{1,3}$/.test(v)) clean.setAttribute(name, v);
      }
      copyInto(el, clean);
      to.appendChild(clean);
    } else {
      copyInto(el, to);
    }
  }
}

const CONTAINER = new Set(["DIV", "SECTION", "ARTICLE"]);
const INLINE = new Set("SPAN B STRONG I EM U S SUB SUP SMALL CODE RUBY".split(" "));

/** Many sites only put line breaks between paragraphs: make real ones, which get spacing. */
function makeParagraphs(root: ParentNode & Node) {
  for (const child of Array.from(root.children)) if (CONTAINER.has(child.tagName)) makeParagraphs(child);
  const nodes = Array.from(root.childNodes);
  if (!nodes.some((n) => n.nodeName === "BR")) return;
  const runs: Node[][] = [[]];
  const out: (Node | Node[])[] = [runs[0]];
  for (const n of nodes) {
    const inline = n.nodeType === Node.TEXT_NODE || INLINE.has(n.nodeName);
    if (inline) runs[runs.length - 1].push(n);
    else {
      if (n.nodeName !== "BR") out.push(n);
      runs.push([]);
      out.push(runs[runs.length - 1]);
    }
  }
  const lengths = runs.map((r) => r.map((n) => n.textContent ?? "").join("").trim().length).filter(Boolean);
  // Short lines are a poem, a list or a status window: those keep their breaks.
  if (lengths.length < 2 || lengths.reduce((a, b) => a + b, 0) / lengths.length < 40) return;
  root.replaceChildren(
    ...out.flatMap((item) => {
      if (!Array.isArray(item)) return [item];
      if (!item.some((n) => n.textContent?.trim())) return [];
      const p = document.createElement("p");
      p.append(...item);
      return [p];
    }),
  );
}

export interface CleanChapter {
  content: DocumentFragment;
  rtl: boolean;
  /** No tags at all: line breaks in the text are the paragraphs. */
  plain: boolean;
}

/**
 * The chapter as new elements holding only text formatting and pictures. Nothing of the site's own
 * elements, scripts, styles or links gets into the app.
 */
export function cleanChapter(html: string): CleanChapter {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const content = document.createDocumentFragment();
  copyInto(doc.body, content);
  makeParagraphs(content);
  const text = content.textContent ?? "";
  const arabic = text.match(/[\u0590-\u08ff\ufb1d-\ufefc]/g)?.length ?? 0;
  const latin = text.match(/[a-z\u00c0-\u024f\u0400-\u04ff\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/gi)?.length ?? 0;
  return { content, rtl: arabic > latin, plain: !content.querySelector("p,br,div,li,h1,h2,h3,section,article") };
}
