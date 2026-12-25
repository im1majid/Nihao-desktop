import type { Language } from "../types/manga";

/** Mihon's date format choices (Settings → Appearance → Date format); "" is the locale default. */
export const DATE_FORMATS = ["", "MM/dd/yy", "dd/MM/yy", "yyyy-MM-dd", "dd MMM yyyy", "MMM dd, yyyy"];

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let n = bytes / 1024;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n < 10 ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
}

const pad = (n: number) => String(n).padStart(2, "0");

function formatPattern(d: Date, pattern: string, lang: Language): string {
  const month = d.toLocaleString(lang, { month: "short" });
  return pattern
    .replace("yyyy", String(d.getFullYear()))
    .replace("yy", String(d.getFullYear()).slice(-2))
    .replace("MMM", month)
    .replace("MM", pad(d.getMonth() + 1))
    .replace("dd", pad(d.getDate()));
}

export function formatAbsoluteDate(ms: number, pattern: string, lang: Language): string {
  const d = new Date(ms);
  return pattern ? formatPattern(d, pattern, lang) : d.toLocaleDateString(lang);
}

/** Dates within a week read "Today", "Yesterday", "3 days ago" when relative timestamps are on. */
export function formatDate(ms: number, pattern: string, relative: boolean, lang: Language): string {
  if (relative) {
    const startOfDay = (t: number) => {
      const d = new Date(t);
      d.setHours(0, 0, 0, 0);
      return d.getTime();
    };
    const days = Math.round((startOfDay(Date.now()) - startOfDay(ms)) / 86_400_000);
    if (days >= 0 && days < 7) {
      return new Intl.RelativeTimeFormat(lang, { numeric: "auto" }).format(-days, "day");
    }
  }
  return formatAbsoluteDate(ms, pattern, lang);
}
