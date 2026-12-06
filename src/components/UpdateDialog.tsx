import { useEffect } from "react";
import { api } from "../lib/tauri";
import { checkForUpdate, dismissUpdate, installUpdate, skipUpdate, useAppVersion, useUpdater } from "../lib/updater";
import { useM, useT } from "../store/useAppStore";
import { Dialog, FilledButton, TextButton } from "./ui";

const RELEASES_URL = "https://github.com/im1majid/mihon-desktop/releases";

/** Mihon's "New version available!" dialog, backed by the Tauri updater. Also runs the quiet
 *  update check shortly after startup. */
export default function UpdateDialog() {
  const { m } = useM();
  const t = useT();
  const appVersion = useAppVersion();
  const { open, phase, update, progress, error } = useUpdater();

  useEffect(() => {
    if (import.meta.env.DEV) return;
    const id = setTimeout(() => void checkForUpdate(false), 5000);
    return () => clearTimeout(id);
  }, []);

  if (!open || !update) return null;
  const busy = phase === "downloading" || phase === "installing";

  return (
    <Dialog
      title={m("update_check_notification_update_available")}
      onClose={dismissUpdate}
      wide
      actions={
        busy ? undefined : (
          <>
            <TextButton onClick={skipUpdate}>{m("update_check_skip")}</TextButton>
            <TextButton onClick={() => void api.openUrl(`${RELEASES_URL}/tag/v${update.version}`)}>
              {m("update_check_open")}
            </TextButton>
            <FilledButton onClick={() => void installUpdate()}>{m("update_check_confirm")}</FilledButton>
          </>
        )
      }
    >
      <p className="text-base text-m-text">Mihon Desktop {update.version}</p>
      {appVersion && (
        <p className="mb-4">
          {t("updateCurrentVersion")}: {appVersion}
        </p>
      )}
      {update.body && <div className="whitespace-pre-wrap select-text">{update.body.trim()}</div>}
      {busy && (
        <div className="mt-5">
          <p className="mb-2 text-m-text">{phase === "installing" ? t("updateInstalling") : t("updateDownloading")}</p>
          <div className="h-1.5 overflow-hidden rounded-full bg-m-overlay/10">
            <div
              className={`h-full rounded-full bg-m-primary transition-[width] ${progress === null ? "w-1/3 animate-pulse" : ""}`}
              style={progress === null ? undefined : { width: `${Math.round(progress * 100)}%` }}
            />
          </div>
        </div>
      )}
      {error && (
        <p className="mt-4 select-text text-m-error">
          {t("updateFailed")}: {error}
        </p>
      )}
    </Dialog>
  );
}
