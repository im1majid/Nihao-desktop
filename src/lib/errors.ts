import { t } from "../i18n";
import { useAppStore } from "../store/useAppStore";
import type { Language } from "../types/manga";

/** Backend text for a source behind Cloudflare while the bypass is off (see suwayomi.rs). */
export const isCloudflareError = (msg: string | null | undefined) => !!msg && msg.includes("protected by Cloudflare");

/** Opens Settings → Advanced, where the Cloudflare bypass switch lives. */
export function openCloudflareSettings() {
  const s = useAppStore.getState();
  s.clearError();
  s.setTab("more");
  s.setSettingsSection("advanced");
  s.setMoreSection("settings");
}

/** Shows known backend errors in the app language. */
export function localizeError(lang: Language, msg: string): string {
  if (isCloudflareError(msg)) return t(lang, "cloudflareNeeded");
  const site = msg.match(/(\S+) wants a site check/);
  if (site) return t(lang, "novelSiteCheck").replace("{0}", site[1]);
  if (msg.includes("this chapter is empty")) return t(lang, "novelEmptyChapter");
  return msg;
}
