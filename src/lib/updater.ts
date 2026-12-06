import { getVersion } from "@tauri-apps/api/app";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { useEffect, useState } from "react";
import { create } from "zustand";

/** In-app updates from the latest published GitHub release (`latest.json`, see tauri.conf.json). */

const SKIP_KEY = "mihon.updater.skippedVersion";

type Phase = "idle" | "checking" | "available" | "downloading" | "installing";

interface UpdaterState {
  phase: Phase;
  update: Update | null;
  /** Download progress 0..1, or null while the size is unknown. */
  progress: number | null;
  error: string | null;
  /** Whether the dialog shows; a background check that finds nothing never opens it. */
  open: boolean;
}

export const useUpdater = create<UpdaterState>(() => ({
  phase: "idle",
  update: null,
  progress: null,
  error: null,
  open: false,
}));

const set = useUpdater.setState;

/**
 * Looks for a newer release. `manual` comes from "Check for updates": it also reports "no new
 * updates" and errors, and ignores a skipped version. Returns false when nothing is available.
 */
export async function checkForUpdate(manual: boolean): Promise<boolean> {
  const { phase } = useUpdater.getState();
  if (phase === "checking" || phase === "downloading" || phase === "installing") return false;
  set({ phase: "checking", error: null });
  try {
    const update = await check();
    if (!update || (!manual && localStorage.getItem(SKIP_KEY) === update.version)) {
      set({ phase: "idle", update: null });
      return false;
    }
    set({ phase: "available", update, open: true });
    return true;
  } catch (e) {
    set({ phase: "idle", update: null });
    if (manual) throw e;
    return false;
  }
}

export function skipUpdate() {
  const { update } = useUpdater.getState();
  if (update) localStorage.setItem(SKIP_KEY, update.version);
  dismissUpdate();
}

export function dismissUpdate() {
  const { phase } = useUpdater.getState();
  if (phase === "downloading" || phase === "installing") return;
  set({ open: false, phase: "idle", error: null });
}

/** Downloads the signed installer, runs it (passive NSIS install) and restarts the app. */
export async function installUpdate() {
  const { update } = useUpdater.getState();
  if (!update) return;
  let total = 0;
  let received = 0;
  set({ phase: "downloading", progress: null, error: null });
  try {
    await update.downloadAndInstall((event) => {
      if (event.event === "Started") {
        total = event.data.contentLength ?? 0;
      } else if (event.event === "Progress") {
        received += event.data.chunkLength;
        set({ progress: total > 0 ? Math.min(1, received / total) : null });
      } else {
        set({ phase: "installing", progress: 1 });
      }
    });
    // On Windows the installer usually closes the app itself; restart in case it did not.
    await relaunch();
  } catch (e) {
    set({ phase: "available", error: String(e) });
  }
}

let appVersion = "";

/** The installed app's version (from tauri.conf.json). */
export function useAppVersion(): string {
  const [version, setVersion] = useState(appVersion);
  useEffect(() => {
    if (appVersion) return;
    getVersion()
      .then((v) => {
        appVersion = v;
        setVersion(v);
      })
      .catch(() => {});
  }, []);
  return version;
}
