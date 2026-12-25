import {
  ArrowLeft,
  BookOpenText,
  Check,
  Code2,
  Compass,
  Download,
  Info,
  Library,
  Loader2,
  Palette,
  Search,
  Shield,
  HardDrive,
  RefreshCw,
} from "lucide-react";
import { useCallback, useEffect, useState, type ComponentType, type ReactNode } from "react";
import NihaoLogo from "../components/NihaoLogo";
import Switch from "../components/Switch";
import { TrackerLoginDialog, TrackerLogo } from "../components/Tracking";
import { CheckboxRow, Dialog, RadioRow, TextButton } from "../components/ui";
import type { MKey } from "../i18n";
import { DATE_FORMATS, formatAbsoluteDate, formatDate } from "../lib/format";
import { api, pickOpenFile, pickSavePath } from "../lib/tauri";
import { checkForUpdate, useAppVersion, useUpdater } from "../lib/updater";
import { THEME_OPTIONS, themeColors, isDarkMode } from "../theme/applyTheme";
import { SETTINGS_KEY, useAppStore, useM, useT, type Prefs, type SettingsSection } from "../store/useAppStore";
import { ORIENTATIONS, READING_MODES, SCALE_TYPES, ZOOM_STARTS, type ReaderOrientation } from "../reader/settings";
import type { CloudflareStatus, Language, ReaderMode, Tracker } from "../types/manga";

type Icon = ComponentType<{ className?: string }>;

const SECTIONS: { id: Exclude<SettingsSection, "main">; title: MKey; summary?: MKey; Icon: Icon }[] = [
  { id: "appearance", title: "pref_category_appearance", summary: "pref_appearance_summary", Icon: Palette },
  { id: "library", title: "pref_category_library", summary: "pref_library_summary", Icon: Library },
  { id: "reader", title: "pref_category_reader", summary: "pref_reader_summary", Icon: BookOpenText },
  { id: "downloads", title: "pref_category_downloads", summary: "pref_downloads_summary", Icon: Download },
  { id: "tracking", title: "pref_category_tracking", summary: "pref_tracking_summary", Icon: RefreshCw },
  { id: "browse", title: "browse", summary: "pref_browse_summary", Icon: Compass },
  { id: "data", title: "label_data_storage", summary: "pref_backup_summary", Icon: HardDrive },
  { id: "security", title: "pref_category_security", summary: "pref_security_summary", Icon: Shield },
  { id: "advanced", title: "pref_category_advanced", summary: "pref_advanced_summary", Icon: Code2 },
  { id: "about", title: "pref_category_about", Icon: Info },
];

// ---------------------------------------------------------------------------
// Preference widgets (Mihon's Preference.PreferenceItem.*)
// ---------------------------------------------------------------------------

function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="pb-2">
      {title && <h3 className="px-6 pb-2 pt-5 text-sm font-medium text-m-primary">{title}</h3>}
      {children}
    </section>
  );
}

function Row({
  title,
  subtitle,
  onClick,
  trailing,
  leading,
  danger,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  onClick?: () => void;
  trailing?: ReactNode;
  leading?: ReactNode;
  danger?: boolean;
}) {
  return (
    <div
      onClick={onClick}
      className={`flex items-center gap-4 px-6 py-3.5 ${onClick ? "cursor-pointer hover:bg-m-overlay/5" : ""}`}
    >
      {leading}
      <div className="min-w-0 flex-1">
        <p className={`text-base ${danger ? "text-m-error" : "text-m-text"}`}>{title}</p>
        {subtitle && <p className="text-sm text-m-muted">{subtitle}</p>}
      </div>
      {trailing}
    </div>
  );
}

function SwitchPref({ title, subtitle, checked, onChange }: { title: string; subtitle?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <Row
      title={title}
      subtitle={subtitle}
      onClick={() => onChange(!checked)}
      trailing={
        <span onClick={(e) => e.stopPropagation()}>
          <Switch checked={checked} onChange={onChange} ariaLabel={title} />
        </span>
      }
    />
  );
}

function ListPref<T extends string | number>({
  title,
  value,
  options,
  onChange,
  subtitle,
}: {
  title: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  subtitle?: string;
}) {
  const { m } = useM();
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value)?.label ?? "";
  return (
    <>
      <Row title={title} subtitle={subtitle ?? current} onClick={() => setOpen(true)} />
      {open && (
        <Dialog title={title} onClose={() => setOpen(false)} actions={<TextButton onClick={() => setOpen(false)}>{m("action_cancel")}</TextButton>}>
          {options.map((o) => (
            <RadioRow
              key={String(o.value)}
              label={o.label}
              selected={o.value === value}
              onClick={() => {
                onChange(o.value);
                setOpen(false);
              }}
            />
          ))}
        </Dialog>
      )}
    </>
  );
}

function MultiPref<T extends string>({
  title,
  values,
  options,
  onChange,
}: {
  title: string;
  values: T[];
  options: { value: T; label: string }[];
  onChange: (v: T[]) => void;
}) {
  const { m } = useM();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<T[]>(values);
  const summary = options.filter((o) => values.includes(o.value)).map((o) => o.label).join(", ") || m("none");
  return (
    <>
      <Row
        title={title}
        subtitle={summary}
        onClick={() => {
          setDraft(values);
          setOpen(true);
        }}
      />
      {open && (
        <Dialog
          title={title}
          onClose={() => setOpen(false)}
          actions={
            <>
              <TextButton onClick={() => setOpen(false)}>{m("action_cancel")}</TextButton>
              <TextButton
                onClick={() => {
                  onChange(draft);
                  setOpen(false);
                }}
              >
                {m("action_ok")}
              </TextButton>
            </>
          }
        >
          {options.map((o) => (
            <CheckboxRow
              key={o.value}
              label={o.label}
              checked={draft.includes(o.value)}
              onChange={(v) => setDraft(v ? [...draft, o.value] : draft.filter((x) => x !== o.value))}
            />
          ))}
        </Dialog>
      )}
    </>
  );
}

function InfoPref({ children }: { children: ReactNode }) {
  return (
    <div className="flex gap-4 px-6 py-3 text-sm text-m-muted">
      <Info className="mt-0.5 size-4 shrink-0" />
      <p>{children}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Screens
// ---------------------------------------------------------------------------

function usePref() {
  const store = useAppStore();
  return {
    store,
    set: <K extends keyof Prefs>(k: K, v: Prefs[K]) => store.setPref(k, v),
  };
}

function AppearanceScreen() {
  const { m } = useM();
  const t = useT();
  const { store, set } = usePref();
  const dark = isDarkMode(store.themeMode);
  const today = Date.now();
  return (
    <>
      <Group title={m("pref_category_theme")}>
        <div className="px-6 py-2">
          <div className="inline-flex overflow-hidden rounded-full border border-m-overlay/20">
            {(["system", "light", "dark"] as const).map((mode) => (
              <button
                key={mode}
                onClick={() => set("themeMode", mode)}
                className={`flex items-center gap-1.5 px-5 py-2 text-sm ${
                  store.themeMode === mode ? "bg-m-pill text-m-text" : "text-m-text hover:bg-m-overlay/5"
                }`}
              >
                {store.themeMode === mode && <Check className="size-4" />}
                {m(mode === "system" ? "theme_system" : mode === "light" ? "theme_light" : "theme_dark")}
              </button>
            ))}
          </div>
        </div>
        <div className="flex gap-3 overflow-x-auto px-6 py-3">
          {THEME_OPTIONS.map((opt) => {
            const c = themeColors(opt.id, dark);
            const active = store.themeId === opt.id;
            return (
              <button key={opt.id} onClick={() => set("themeId", opt.id)} className="flex w-24 shrink-0 flex-col items-center gap-2">
                <span
                  style={{ background: c.background, borderColor: active ? c.primary : "transparent" }}
                  className="flex h-36 w-24 flex-col gap-1.5 rounded-2xl border-4 p-2"
                >
                  <span style={{ background: c.onSurface }} className="h-2.5 w-3/4 rounded-full opacity-80" />
                  <span style={{ background: c.surfaceContainerHigh }} className="h-12 w-full rounded-lg" />
                  <span style={{ background: c.primary }} className="h-2.5 w-1/2 rounded-full" />
                  <span className="mt-auto flex gap-1">
                    <span style={{ background: c.secondaryContainer }} className="h-3 flex-1 rounded-full" />
                    <span style={{ background: c.surfaceContainer }} className="h-3 flex-1 rounded-full" />
                  </span>
                </span>
                <span className={`text-center text-xs ${active ? "text-m-primary" : "text-m-text"}`}>
                  {opt.id === "DarkTeal" ? t("themeDarkTeal") : m(opt.label as MKey)}
                </span>
              </button>
            );
          })}
        </div>
        {dark && <SwitchPref title={m("pref_dark_theme_pure_black")} checked={store.pureBlack} onChange={(v) => set("pureBlack", v)} />}
      </Group>
      <Group title={m("pref_category_display")}>
        <ListPref<Language>
          title={m("pref_app_language")}
          value={store.language}
          options={[
            { value: "en", label: "English" },
            { value: "ar", label: "العربية" },
          ]}
          onChange={store.setLanguage}
        />
        <ListPref
          title={m("pref_date_format")}
          value={store.dateFormat}
          options={DATE_FORMATS.map((f) => ({
            value: f,
            label: f ? `${f} (${formatAbsoluteDate(today, f, store.language)})` : `${m("label_default")} (${formatAbsoluteDate(today, "", store.language)})`,
          }))}
          onChange={(v) => set("dateFormat", v)}
        />
        <SwitchPref
          title={m("pref_relative_format")}
          subtitle={m("pref_relative_format_summary", formatDate(today, store.dateFormat, true, store.language), formatAbsoluteDate(today, store.dateFormat, store.language))}
          checked={store.relativeTime}
          onChange={(v) => set("relativeTime", v)}
        />
      </Group>
    </>
  );
}

function LibraryScreen() {
  const { m, mp } = useM();
  const { store, set } = usePref();
  const cats = store.categories.filter((c) => c.id > 0);
  const restrictions = [
    { value: "has_unread", label: m("pref_update_only_completely_read") },
    { value: "not_started", label: m("pref_update_only_started") },
    { value: "completed", label: m("pref_update_only_non_completed") },
  ];
  return (
    <>
      <Group title={m("categories")}>
        <Row title={m("action_edit_categories")} subtitle={mp("num_categories", cats.length)} onClick={() => store.setMoreSection("categories")} />
        <ListPref
          title={m("default_category")}
          value={store.defaultCategory}
          options={[
            { value: -1, label: m("default_category_summary") },
            { value: 0, label: m("label_default") },
            ...cats.map((c) => ({ value: c.id, label: c.name })),
          ]}
          onChange={(v) => set("defaultCategory", v)}
        />
      </Group>
      <Group title={m("pref_category_library_update")}>
        <ListPref
          title={m("pref_library_update_interval")}
          value={store.libraryUpdateInterval}
          options={[
            { value: 0, label: m("update_never") },
            { value: 12, label: m("update_12hour") },
            { value: 24, label: m("update_24hour") },
            { value: 48, label: m("update_48hour") },
            { value: 72, label: m("update_72hour") },
            { value: 168, label: m("update_weekly") },
          ]}
          onChange={(v) => set("libraryUpdateInterval", v)}
        />
        <MultiPref
          title={m("pref_library_update_smart_update")}
          values={store.libraryUpdateSkip}
          options={restrictions}
          onChange={(v) => set("libraryUpdateSkip", v)}
        />
      </Group>
      <Group title={m("pref_behavior")}>
        <SwitchPref title={m("pref_hide_missing_chapter_indicators")} checked={store.hideMissingChapters} onChange={(v) => set("hideMissingChapters", v)} />
      </Group>
    </>
  );
}

function ReaderScreen() {
  const { m } = useM();
  const t = useT();
  const { store, set } = usePref();
  return (
    <>
      <Group>
        <ListPref<ReaderMode>
          title={m("pref_viewer_type")}
          value={store.defaultMode}
          options={READING_MODES.map(({ mode, label }) => ({ value: mode, label: m(label) }))}
          onChange={store.setDefaultMode}
        />
        <ListPref<ReaderOrientation>
          title={m("pref_rotation_type")}
          value={store.defaultOrientation}
          options={ORIENTATIONS.map(({ value, label }) => ({ value, label: m(label) }))}
          onChange={(v) => set("defaultOrientation", v)}
        />
      </Group>
      <Group title={m("pref_category_display")}>
        <ListPref
          title={m("pref_reader_theme")}
          value={store.readerBackground}
          options={[
            { value: "white", label: m("white_background") },
            { value: "gray", label: m("gray_background") },
            { value: "black", label: m("black_background") },
            { value: "automatic", label: m("automatic_background") },
          ]}
          onChange={(v) => set("readerBackground", v)}
        />
        <SwitchPref title={m("pref_fullscreen")} checked={store.readerFullscreen} onChange={(v) => set("readerFullscreen", v)} />
        <SwitchPref title={m("pref_show_page_number")} checked={store.showPageNumber} onChange={(v) => set("showPageNumber", v)} />
      </Group>
      <Group title={m("pref_category_reading")}>
        <SwitchPref title={m("pref_skip_read_chapters")} checked={store.skipRead} onChange={(v) => set("skipRead", v)} />
      </Group>
      <Group title={m("pager_viewer")}>
        <ListPref<number>
          title={m("pref_image_scale_type")}
          value={store.imageScaleType}
          options={SCALE_TYPES.map((label, i) => ({ value: i + 1, label: m(label) }))}
          onChange={(v) => set("imageScaleType", v)}
        />
        <ListPref<number>
          title={m("pref_zoom_start")}
          value={store.zoomStart}
          options={ZOOM_STARTS.map((label, i) => ({ value: i + 1, label: m(label) }))}
          onChange={(v) => set("zoomStart", v)}
        />
        <SwitchPref title={m("pref_crop_borders")} checked={store.cropBorders} onChange={(v) => set("cropBorders", v)} />
        <SwitchPref title={m("pref_landscape_zoom")} checked={store.landscapeZoom} onChange={(v) => set("landscapeZoom", v)} />
        <SwitchPref title={m("pref_navigate_pan")} checked={store.navigateToPan} onChange={(v) => set("navigateToPan", v)} />
      </Group>
      <Group title={m("webtoon_viewer")}>
        <Row
          title={m("pref_webtoon_side_padding")}
          subtitle={`${store.webtoonSidePadding}%`}
          trailing={
            <input
              type="range"
              min={0}
              max={25}
              step={1}
              value={store.webtoonSidePadding}
              onChange={(e) => set("webtoonSidePadding", Number(e.target.value))}
              className="w-48 accent-[var(--primary)]"
            />
          }
        />
        <SwitchPref title={m("pref_crop_borders")} checked={store.cropBordersWebtoon} onChange={(v) => set("cropBordersWebtoon", v)} />
        <SwitchPref
          title={m("pref_double_tap_zoom")}
          checked={store.webtoonDoubleTapZoomEnabled}
          onChange={(v) => set("webtoonDoubleTapZoomEnabled", v)}
        />
      </Group>
      <InfoPref>{t("shortcuts")}</InfoPref>
    </>
  );
}

function DownloadsScreen() {
  const { m, mp } = useM();
  const t = useT();
  const { store, set } = usePref();
  const ahead = [
    { value: 0, label: m("disabled") },
    ...[1, 2, 3, 5, 10, 20].map((n) => ({ value: n, label: mp("next_unread_chapters", n) })),
  ];
  return (
    <>
      <Row
        title={t("manageDownloads")}
        subtitle={t("manageDownloadsSummary")}
        leading={<Download className="size-5 shrink-0 text-m-primary" />}
        onClick={() => store.setMoreSection("downloaded")}
      />
      <Group title={m("pref_category_delete_chapters")}>
        <SwitchPref title={m("pref_remove_after_marked_as_read")} checked={store.removeAfterMarkedRead} onChange={(v) => set("removeAfterMarkedRead", v)} />
      </Group>
      <Group title={t("comics")}>
        <SwitchPref title={m("pref_download_new")} checked={store.autoDownloadNewChapters} onChange={store.setAutoDownloadNewChapters} />
        <ListPref
          title={m("auto_download_while_reading")}
          value={store.downloadAheadCount}
          options={ahead}
          onChange={store.setDownloadAheadCount}
        />
      </Group>
      <Group title={t("novels")}>
        <SwitchPref title={m("pref_download_new")} checked={store.novelAutoDownloadNew} onChange={(v) => set("novelAutoDownloadNew", v)} />
        <ListPref
          title={m("auto_download_while_reading")}
          value={store.novelDownloadAheadCount}
          options={ahead}
          onChange={(v) => set("novelDownloadAheadCount", v)}
        />
        <InfoPref>{t("downloadAheadInfo")}</InfoPref>
      </Group>
    </>
  );
}

function TrackingScreen() {
  const { m } = useM();
  const t = useT();
  const { store, set } = usePref();
  const [trackers, setTrackers] = useState<Tracker[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [login, setLogin] = useState<Tracker | null>(null);
  const [logout, setLogout] = useState<Tracker | null>(null);

  const load = useCallback(() => {
    api
      .getTrackers()
      .then((list) => {
        setTrackers(list);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  useEffect(load, [load]);

  return (
    <>
      <Group>
        <SwitchPref title={m("pref_auto_update_manga_sync")} checked={store.trackAfterReading} onChange={(v) => set("trackAfterReading", v)} />
        <ListPref
          title={m("pref_auto_update_manga_on_mark_read")}
          value={store.trackOnMarkRead}
          options={[
            { value: "always", label: m("lock_always") },
            { value: "ask", label: m("default_category_summary") },
            { value: "never", label: m("lock_never") },
          ]}
          onChange={(v) => set("trackOnMarkRead", v)}
        />
      </Group>
      <Group title={m("services")}>
        {!trackers && !error && (
          <div className="flex justify-center py-6">
            <Loader2 className="size-6 animate-spin text-m-primary" />
          </div>
        )}
        {error && (
          <div className="px-6 py-3 text-sm">
            <p className="text-m-text">{t("suwayomiOffline")}</p>
            <p className="mt-1 text-m-muted select-text">{error}</p>
            <button onClick={load} className="mt-2 text-m-primary">
              {m("action_retry")}
            </button>
          </div>
        )}
        {trackers?.map((tr) => (
          <Row
            key={tr.id}
            leading={<TrackerLogo tracker={tr} size={44} />}
            title={tr.name}
            onClick={() => (tr.isLoggedIn ? setLogout(tr) : setLogin(tr))}
            trailing={tr.isLoggedIn ? <Check className="size-5 text-m-primary" /> : undefined}
          />
        ))}
        <InfoPref>{m("tracking_info")}</InfoPref>
      </Group>
      {login && <TrackerLoginDialog tracker={login} onClose={() => setLogin(null)} onDone={load} />}
      {logout && (
        <Dialog
          title={m("logout_title", logout.name)}
          onClose={() => setLogout(null)}
          actions={
            <>
              <TextButton onClick={() => setLogout(null)}>{m("action_cancel")}</TextButton>
              <TextButton
                danger
                onClick={() => {
                  const target = logout;
                  setLogout(null);
                  void api
                    .trackerLogout(target.id)
                    .then(() => {
                      store.showToast(m("logout_success"));
                      load();
                    })
                    .catch((e) => store.showToast(String(e)));
                }}
              >
                {m("logout")}
              </TextButton>
            </>
          }
        />
      )}
    </>
  );
}

function BrowseScreen() {
  const { m, mp } = useM();
  const t = useT();
  const { store, set } = usePref();
  const [urlDraft, setUrlDraft] = useState(store.suwayomiUrl);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    void api
      .getSuwayomiUrl()
      .then(setUrlDraft)
      .catch(() => {});
    void store.checkSuwayomi();
    void store.loadExtensionRepos();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const status = store.suwayomiStatus;
  return (
    <>
      <Group title={m("label_sources")}>
        <SwitchPref title={m("pref_hide_in_library_items")} checked={store.hideInLibraryItems} onChange={(v) => set("hideInLibraryItems", v)} />
      </Group>
      <Group title={m("pref_category_extensions")}>
        <Row
          title={m("extensionStores")}
          subtitle={mp("num_repos", store.extensionRepos.length)}
          onClick={() => {
            store.setTab("browse");
            store.setBrowseTab("extensions");
            store.setBrowseView({ kind: "stores" });
          }}
        />
        <MultiPref
          title={m("pref_allowed_content_warnings")}
          values={store.allowedContentWarnings}
          options={[
            { value: "safe", label: m("ext_content_warning_safe") },
            { value: "mixed", label: m("ext_content_warning_mixed") },
            { value: "nsfw", label: m("ext_content_warning_nsfw") },
          ]}
          onChange={(v) => set("allowedContentWarnings", v)}
        />
      </Group>
      <Group title={t("serverSection")}>
        <div className="px-6 py-2">
          <div className="flex items-center justify-between">
            <span className="text-base text-m-text">{t("suwayomiServerUrl")}</span>
            <span className={`flex items-center gap-1.5 text-xs ${status?.connected ? "text-m-primary" : "text-m-error"}`}>
              <span className={`size-2 rounded-full ${status?.connected ? "bg-m-primary" : "bg-m-error"}`} />
              {status?.connected ? t("suwayomiConnected") : t("suwayomiDisconnected")}
            </span>
          </div>
          <div className="mt-3 flex gap-2">
            <input
              value={urlDraft}
              onChange={(e) => setUrlDraft(e.target.value)}
              placeholder="http://127.0.0.1:4567"
              className="flex-1 rounded-xl border border-m-overlay/15 bg-m-bg px-3.5 py-2 text-sm text-m-text outline-none select-text focus:border-m-primary"
            />
            <button
              onClick={() => {
                setTesting(true);
                void store.saveSuwayomiUrl(urlDraft).finally(() => setTesting(false));
              }}
              disabled={testing}
              className="flex items-center gap-2 rounded-xl bg-m-primary px-4 py-2 text-sm font-semibold text-m-on-primary disabled:opacity-50"
            >
              {testing ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
              {m("action_save")}
            </button>
          </div>
          <p className="mt-2 text-xs text-m-muted select-text">
            {status?.connected
              ? `${status.sourceCount} ${t("sources")} · ${status.extensionCount} ${t("installed")}${status.version ? ` · ${status.version}` : ""}`
              : status?.error}
          </p>
        </div>
      </Group>
    </>
  );
}

function DataScreen() {
  const { m } = useM();
  const t = useT();
  const { store, set } = usePref();
  const [busy, setBusy] = useState(false);

  const createBackup = async () => {
    const name = `nihao_${new Date().toISOString().slice(0, 10)}.json`;
    const path = await pickSavePath(name, "json");
    if (!path) return;
    setBusy(true);
    try {
      const backup = JSON.parse(await api.exportBackup());
      const settings = Object.fromEntries(
        Object.entries(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}").state ?? {}),
      );
      await api.writeTextFile(path, JSON.stringify({ ...backup, settings }, null, 2));
      store.showToast(t("backupCreated"));
    } catch (e) {
      store.showToast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const restoreBackup = async () => {
    const path = await pickOpenFile("json");
    if (!path) return;
    setBusy(true);
    try {
      const text = await api.readTextFile(path);
      const count = await api.importBackup(text);
      const settings = JSON.parse(text).settings;
      if (settings && typeof settings === "object") useAppStore.setState(settings);
      await Promise.all([store.loadLibrary(), store.loadCategories(), store.loadHistory()]);
      store.showToast(`${t("backupRestored")} (${count})`);
    } catch (e) {
      store.showToast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Group title={m("label_backup")}>
        <div className="flex gap-3 px-6 py-2">
          <button
            disabled={busy}
            onClick={() => void createBackup()}
            className="flex-1 rounded-full bg-m-primary py-2.5 text-sm font-medium text-m-on-primary disabled:opacity-50"
          >
            {m("pref_create_backup")}
          </button>
          <button
            disabled={busy}
            onClick={() => void restoreBackup()}
            className="flex-1 rounded-full border border-m-overlay/20 py-2.5 text-sm font-medium text-m-primary disabled:opacity-50"
          >
            {m("pref_restore_backup")}
          </button>
        </div>
        <InfoPref>{m("backup_info")}</InfoPref>
      </Group>
      <Group title={m("pref_storage_usage")}>
        <Row
          title={m("pref_clear_chapter_cache")}
          onClick={() =>
            void api
              .clearImageCache()
              .then(() => store.showToast(m("cache_deleted", "")))
              .catch((e) => store.showToast(String(e)))
          }
        />
        <SwitchPref title={m("pref_auto_clear_chapter_cache")} checked={store.autoClearChapterCache} onChange={(v) => set("autoClearChapterCache", v)} />
      </Group>
    </>
  );
}

function SecurityScreen() {
  const { m } = useM();
  const { store, set } = usePref();
  return (
    <Group title={m("pref_security")}>
      <ListPref
        title={m("secure_screen")}
        value={store.secureScreen}
        options={[
          { value: "always", label: m("lock_always") },
          { value: "incognito", label: m("pref_incognito_mode") },
          { value: "never", label: m("lock_never") },
        ]}
        onChange={(v) => set("secureScreen", v)}
      />
      <InfoPref>{m("secure_screen_summary")}</InfoPref>
    </Group>
  );
}

/** Settings → Advanced → Networking: the optional FlareSolverr-based Cloudflare bypass. */
function CloudflarePref() {
  const t = useT();
  const [status, setStatus] = useState<CloudflareStatus | null>(null);
  const busy = !!status && ["downloading", "extracting", "starting"].includes(status.state);

  useEffect(() => {
    let alive = true;
    const load = () => api.getCloudflareStatus().then((s) => alive && setStatus(s)).catch(() => {});
    void load();
    const id = setInterval(load, busy ? 700 : 3000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [busy]);

  const toggle = (on: boolean) => {
    api
      .setCloudflareBypass(on)
      .then(setStatus)
      .catch((e) => useAppStore.setState({ error: String(e) }));
  };

  const mb = (b?: number | null) => `${Math.round((b ?? 0) / 1e6)} MB`;
  let subtitle = t("cloudflareBypassSummary");
  if (status?.state === "downloading")
    subtitle = `${t("cloudflareDownloading")} · ${mb(status.doneBytes)} / ${mb(status.totalBytes)}`;
  else if (status?.state === "extracting") subtitle = `${t("cloudflareExtracting")} · ${Math.round(status.progress ?? 0)}%`;
  else if (status?.state === "starting") subtitle = t("cloudflareStarting");
  else if (status?.state === "running") subtitle = t("cloudflareRunning");
  else if (status?.state === "error") subtitle = `${t("cloudflareError")}: ${status.message ?? ""}`;

  const enabled = !!status?.enabled;
  return (
    <>
      <SwitchPref title={t("cloudflareBypass")} subtitle={subtitle} checked={enabled} onChange={toggle} />
      {(status?.state === "downloading" || status?.state === "extracting") && (
        <div className="mx-6 -mt-1 mb-3 h-1 overflow-hidden rounded-full bg-m-overlay/10">
          <div className="h-full rounded-full bg-m-primary transition-[width]" style={{ width: `${Math.round(status.progress ?? 0)}%` }} />
        </div>
      )}
    </>
  );
}

function AdvancedScreen() {
  const { m } = useM();
  const t = useT();
  const { store, set } = usePref();
  return (
    <>
      <Group title="Discord">
        <SwitchPref
          title={t("discordRpc")}
          subtitle={store.incognitoMode && store.discordRpc ? t("discordIncognitoPaused") : t("discordRpcSummary")}
          checked={store.discordRpc}
          onChange={(v) => set("discordRpc", v)}
        />
        {store.discordRpc && (
          <SwitchPref
            title={t("discordShowIdle")}
            subtitle={t("discordShowIdleSummary")}
            checked={store.discordShowIdle}
            onChange={(v) => set("discordShowIdle", v)}
          />
        )}
      </Group>
      <Group title={m("label_network")}>
        <CloudflarePref />
      </Group>
      <Group title={m("label_data")}>
        <Row
          title={m("pref_clear_database")}
          subtitle={m("pref_clear_database_summary")}
          onClick={async () => {
            if (!(await store.askConfirm(m("pref_clear_database_summary"), m("pref_clear_database")))) return;
            try {
              const n = await api.clearDatabase();
              await Promise.all([store.loadHistory(), store.loadLibrary()]);
              store.showToast(`${t("databaseCleared")} (${n})`);
            } catch (e) {
              store.showToast(String(e));
            }
          }}
        />
      </Group>
      <Group title={m("label_library")}>
        <Row
          title={m("pref_refresh_library_covers")}
          onClick={() =>
            void api
              .clearImageCache()
              .then(() => store.loadLibrary())
              .then(() => store.showToast(t("cacheCleared")))
          }
        />
        <Row
          title={m("pref_reset_viewer_flags")}
          onClick={() => {
            set("chapterSettings", {});
            store.showToast(m("pref_reset_viewer_flags_success"));
          }}
        />
      </Group>
    </>
  );
}

function AboutScreen() {
  const { m } = useM();
  const t = useT();
  const status = useAppStore((s) => s.suwayomiStatus);
  const appVersion = useAppVersion();
  const checking = useUpdater((s) => s.phase === "checking");
  const onCheck = () => {
    checkForUpdate(true)
      .then((found) => {
        if (!found) useAppStore.getState().showToast(m("update_check_no_new_updates"));
      })
      .catch((e) => useAppStore.setState({ error: `${t("updateCheckFailed")}: ${e}` }));
  };
  const links: { label: string; url: string }[] = [
    // This app's own repository (releases, issues), then the original Mihon for Android it is based on.
    { label: "GitHub", url: "https://github.com/im1majid/Nihao-desktop" },
    { label: "Mihon (Android)", url: "https://github.com/mihonapp/mihon" },
    { label: "Suwayomi-Server", url: "https://github.com/Suwayomi/Suwayomi-Server" },
  ];
  return (
    <>
      <div className="flex justify-center border-b border-m-overlay/5 py-8">
        <NihaoLogo className="size-16 text-m-text" />
      </div>
      <Group>
        <Row title={m("version")} subtitle={`Nihao ${appVersion}`} />
        <Row title={m("check_for_updates")} onClick={checking ? undefined : onCheck} subtitle={checking ? "…" : undefined} />
        {status?.version && <Row title="Suwayomi-Server" subtitle={status.version} />}
      </Group>
      <Group>
        {links.map((l) => (
          <Row key={l.url} title={l.label} subtitle={l.url} onClick={() => void api.openUrl(l.url)} />
        ))}
      </Group>
    </>
  );
}

const SCREENS: Record<Exclude<SettingsSection, "main">, () => ReactNode> = {
  appearance: AppearanceScreen,
  library: LibraryScreen,
  reader: ReaderScreen,
  downloads: DownloadsScreen,
  tracking: TrackingScreen,
  browse: BrowseScreen,
  data: DataScreen,
  security: SecurityScreen,
  advanced: AdvancedScreen,
  about: AboutScreen,
};

/** Mihon's Settings, laid out like its tablet two-pane screen. */
export default function SettingsPage({ onBack }: { onBack: () => void }) {
  const { m } = useM();
  const appVersion = useAppVersion();
  const { settingsSection, setSettingsSection } = useAppStore();
  const [query, setQuery] = useState("");
  const active = settingsSection === "main" ? "appearance" : settingsSection;
  const Screen = SCREENS[active];
  const visible = SECTIONS.filter((s) => !query || m(s.title).toLowerCase().includes(query.toLowerCase()));

  return (
    <div className="flex h-full flex-col bg-m-bg">
      <header className="flex h-16 shrink-0 items-center gap-3 px-4">
        <button onClick={onBack} className="rounded-full p-2 text-m-text hover:bg-m-overlay/10" aria-label={m("action_cancel")}>
          <ArrowLeft className="size-5 rtl:rotate-180" />
        </button>
        <h1 className="text-xl text-m-text">{m("label_settings")}</h1>
      </header>
      <div className="flex min-h-0 flex-1">
        <nav className="w-80 shrink-0 overflow-y-auto border-e border-m-overlay/5 pb-4">
          <div className="mx-4 mb-2 flex items-center gap-2 rounded-full bg-m-surface px-4">
            <Search className="size-4 text-m-muted" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={m("action_search")}
              className="h-11 flex-1 bg-transparent text-sm text-m-text outline-none select-text"
            />
          </div>
          {visible.map(({ id, title, summary, Icon }) => (
            <button
              key={id}
              onClick={() => setSettingsSection(id)}
              className={`mx-2 flex w-[calc(100%-1rem)] items-center gap-5 rounded-full px-4 py-3.5 text-start ${
                active === id ? "bg-m-pill" : "hover:bg-m-overlay/5"
              }`}
            >
              <Icon className="size-6 shrink-0 text-m-primary" />
              <div className="min-w-0">
                <p className="truncate text-base text-m-text">{m(title)}</p>
                <p className="truncate text-sm text-m-muted">
                  {summary ? m(summary) : `Nihao ${appVersion}`}
                </p>
              </div>
            </button>
          ))}
        </nav>
        <div className="min-w-0 flex-1 overflow-y-auto pb-10">
          <h2 className="px-6 pb-1 pt-2 text-2xl text-m-text">{m(SECTIONS.find((s) => s.id === active)!.title)}</h2>
          <Screen />
        </div>
      </div>
    </div>
  );
}
