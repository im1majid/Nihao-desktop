import { EyeOff, Loader2, MoreVertical, RefreshCw, Search } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { t as translate, type MKey } from "../i18n";
import { formatAbsoluteDate } from "../lib/format";
import { api, getProxyUrl } from "../lib/tauri";
import { useAppStore, useM, useT } from "../store/useAppStore";
import type { MangaTracking, TrackPatch, TrackRecord, TrackSearchResult, Tracker } from "../types/manga";
import { CheckboxRow, Dialog, FilledButton, Menu, MenuItem, RadioRow, TextButton } from "./ui";

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Suwayomi sends English status names; show Mihon's translated ones where they match. */
const STATUS_KEYS: Record<string, MKey> = {
  reading: "reading",
  completed: "completed",
  "on hold": "on_hold",
  dropped: "dropped",
  "plan to read": "plan_to_read",
  rereading: "repeating",
};

export function useStatusLabel() {
  const { m } = useM();
  return (name: string) => {
    const key = STATUS_KEYS[name.toLowerCase()];
    return key ? m(key) : name;
  };
}

export function TrackerLogo({ tracker, size = 48, onClick }: { tracker: Tracker; size?: number; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      title={tracker.name}
      style={{ width: size, height: size }}
      className="shrink-0 overflow-hidden rounded-xl bg-m-highest disabled:cursor-default"
    >
      <img src={getProxyUrl(tracker.iconUrl)} alt={tracker.name} className="size-full object-cover" draggable={false} />
    </button>
  );
}

/** Log in to a Suwayomi tracker: OAuth in the system browser, or username/e-mail + password. */
export function TrackerLoginDialog({ tracker, onClose, onDone }: { tracker: Tracker; onClose: () => void; onDone: () => void }) {
  const { m } = useM();
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [user, setUser] = useState("");
  const [pass, setPass] = useState("");
  const [callback, setCallback] = useState("");
  const oauth = !!tracker.authUrl;

  const finish = useCallback(() => {
    useAppStore.getState().showToast(m("login_success"));
    onDone();
    onClose();
  }, [m, onDone, onClose]);

  useEffect(() => {
    if (!oauth) return;
    let active = true;
    setBusy(true);
    api
      .trackerLoginOAuth(tracker.id)
      .then(() => active && finish())
      .catch((e) => active && setError(errMsg(e)))
      .finally(() => active && setBusy(false));
    return () => {
      active = false;
    };
  }, [oauth, tracker.id, finish]);

  const submitCredentials = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.trackerLoginCredentials(tracker.id, user, pass);
      finish();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const submitCallback = async () => {
    setError(null);
    try {
      await api.trackerLoginCallback(tracker.id, callback);
      finish();
    } catch (e) {
      setError(errMsg(e));
    }
  };

  const input =
    "w-full rounded-xl border border-m-overlay/15 bg-m-bg px-3.5 py-2.5 text-sm text-m-text outline-none select-text focus:border-m-primary";

  return (
    <Dialog
      title={m("login_title", tracker.name)}
      onClose={onClose}
      actions={
        oauth ? (
          <>
            <TextButton onClick={onClose}>{m("action_cancel")}</TextButton>
            <TextButton onClick={() => void submitCallback()} disabled={!callback.trim()}>
              {m("login")}
            </TextButton>
          </>
        ) : (
          <>
            <TextButton onClick={onClose}>{m("action_cancel")}</TextButton>
            <FilledButton onClick={() => void submitCredentials()} disabled={busy || !user.trim() || !pass}>
              {busy ? m("logging_in") : m("login")}
            </FilledButton>
          </>
        )
      }
    >
      <div className="flex items-center gap-3 pb-4">
        <TrackerLogo tracker={tracker} size={40} />
        <span className="text-base text-m-text">{tracker.name}</span>
      </div>
      {oauth ? (
        <div className="space-y-3">
          {busy && (
            <p className="flex items-center gap-2 text-m-text">
              <Loader2 className="size-4 animate-spin text-m-primary" /> {t("waitingForBrowser")}
            </p>
          )}
          <p>{t("pasteCallbackHint")}</p>
          <input value={callback} onChange={(e) => setCallback(e.target.value)} placeholder="http://127.0.0.1:…/tracker-oauth?…" className={input} />
        </div>
      ) : (
        <div className="space-y-3">
          <input
            autoFocus
            value={user}
            onChange={(e) => setUser(e.target.value)}
            placeholder={tracker.name.toLowerCase() === "kitsu" ? m("email") : m("username")}
            className={input}
          />
          <input
            type="password"
            value={pass}
            onChange={(e) => setPass(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void submitCredentials()}
            placeholder={m("password")}
            className={input}
          />
        </div>
      )}
      {error && <p className="mt-3 text-m-error select-text">{error}</p>}
    </Dialog>
  );
}

type Editing =
  | { kind: "status" | "chapters" | "score" | "start" | "finish" | "remove"; record: TrackRecord; tracker: Tracker }
  | { kind: "search"; tracker: Tracker; record?: TrackRecord }
  | null;

/** Mihon's tracking sheet (TrackInfoDialogHome) for one entry. */
export function TrackingSheet({ mangaId, mangaTitle, onClose }: { mangaId: number; mangaTitle: string; onClose: () => void }) {
  const { m } = useM();
  const t = useT();
  const statusLabel = useStatusLabel();
  const { language, dateFormat, setTab, setMoreSection, setSettingsSection, closeManga, showToast, refreshDetail, loadLibrary } =
    useAppStore();
  const trackingRev = useAppStore((s) => s.trackingRev);
  const [data, setData] = useState<MangaTracking | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  const [menuFor, setMenuFor] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await api.getMangaTracking(mangaId));
      setError(null);
    } catch (e) {
      setError(errMsg(e));
    }
  }, [mangaId]);

  // Reload after progress is sent to the trackers in the background.
  useEffect(() => {
    void load();
  }, [load, trackingRev]);

  /** Mihon's RefreshTracks: pull status, chapters, score and dates from the trackers' sites. */
  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const { marked, failed } = await api.refreshTracking(mangaId);
      await load();
      const store = useAppStore.getState();
      // Chapters the trackers already counted became read here.
      if (marked > 0) await Promise.all([store.refreshDetail(), store.loadLibrary()]);
      if (failed.length > 0) store.showToast(translate(store.language, "trackingRefreshFailed").replace("{0}", failed.join(", ")));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setRefreshing(false);
    }
  }, [mangaId, load]);

  // Mihon refreshes the trackers each time the sheet opens.
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const patch = async (record: TrackRecord, p: TrackPatch) => {
    try {
      const marked = await api.updateTrack(mangaId, record.id, p);
      await load();
      if (marked > 0) await Promise.all([refreshDetail(), loadLibrary()]);
    } catch (e) {
      setError(errMsg(e));
    }
    setEditing(null);
  };

  const loggedIn = (data?.trackers ?? []).filter((tr) => tr.isLoggedIn);
  const fmt = (ms: number) => (ms > 0 ? formatAbsoluteDate(ms, dateFormat, language) : null);

  const copy = (text: string) => {
    void navigator.clipboard.writeText(text).then(() => showToast(t("copiedToClipboard")));
  };

  return (
    <Dialog
      title={
        <span className="flex items-center gap-2">
          <span className="flex-1">{m("manga_tracking_tab")}</span>
          {data?.supported && data.records.some((r) => loggedIn.some((tr) => tr.id === r.trackerId)) && (
            <button
              onClick={() => void refresh()}
              disabled={refreshing}
              title={m("action_webview_refresh")}
              aria-label={m("action_webview_refresh")}
              className="rounded-full p-2 text-m-text hover:bg-m-overlay/10 disabled:opacity-60"
            >
              <RefreshCw className={`size-5 ${refreshing ? "animate-spin" : ""}`} />
            </button>
          )}
        </span>
      }
      onClose={onClose}
      wide
    >
      {!data && !error && (
        <div className="flex justify-center py-8">
          <Loader2 className="size-6 animate-spin text-m-primary" />
        </div>
      )}
      {error && <p className="mb-4 text-m-error select-text">{error}</p>}
      {data && !data.supported && <p className="text-m-text">{t("trackingUnsupported")}</p>}
      {data?.supported && loggedIn.length === 0 && (
        <div className="space-y-4 text-m-text">
          <p>{m("tracking_info")}</p>
          <FilledButton
            onClick={() => {
              onClose();
              closeManga();
              setTab("more");
              setMoreSection("settings");
              setSettingsSection("tracking");
            }}
          >
            {m("pref_category_tracking")}
          </FilledButton>
        </div>
      )}
      {data?.supported && (
        <div className="space-y-6">
          {loggedIn.map((tracker) => {
            const record = data.records.find((r) => r.trackerId === tracker.id);
            if (!record) {
              return (
                <div key={tracker.id} className="flex items-center gap-4">
                  <TrackerLogo tracker={tracker} />
                  <button
                    onClick={() => setEditing({ kind: "search", tracker })}
                    className="flex-1 rounded-full py-2.5 text-sm font-medium text-m-primary hover:bg-m-overlay/5"
                  >
                    {m("add_tracking")}
                  </button>
                </div>
              );
            }
            const status = tracker.statuses.find((s) => s.value === record.status);
            const chapters = `${Math.floor(record.lastChapterRead)}${record.totalChapters > 0 ? ` / ${record.totalChapters}` : ""}`;
            const supportsScore = tracker.scores.length > 0;
            const cell = "flex min-h-12 flex-1 items-center justify-center p-3 text-center text-sm hover:bg-m-overlay/5";
            return (
              <div key={tracker.id}>
                <div className="flex items-center">
                  <div className="relative">
                    <TrackerLogo tracker={tracker} onClick={() => void api.openUrl(record.remoteUrl)} />
                    {record.private && (
                      <span title={m("tracked_privately")} className="absolute -end-1 -top-1 rounded-full bg-m-primary p-0.5">
                        <EyeOff className="size-3 text-m-on-primary" />
                      </span>
                    )}
                  </div>
                  <button
                    onClick={() => setEditing({ kind: "search", tracker, record })}
                    className="h-12 min-w-0 flex-1 truncate ps-4 text-start text-base text-m-text"
                  >
                    {record.title}
                  </button>
                  <span className="mx-1 h-8 w-px bg-m-overlay/10" />
                  <div className="relative">
                    <button
                      onClick={() => setMenuFor(menuFor === tracker.id ? null : tracker.id)}
                      className="rounded-full p-2 text-m-text hover:bg-m-overlay/10"
                      aria-label={m("label_more")}
                    >
                      <MoreVertical className="size-5" />
                    </button>
                    <Menu open={menuFor === tracker.id} onClose={() => setMenuFor(null)}>
                      <MenuItem onClick={() => (setMenuFor(null), void api.openUrl(record.remoteUrl))}>
                        {m("action_open_in_browser")}
                      </MenuItem>
                      <MenuItem onClick={() => (setMenuFor(null), copy(record.remoteUrl))}>{m("action_copy_link")}</MenuItem>
                      {tracker.supportsPrivateTracking && (
                        <MenuItem onClick={() => (setMenuFor(null), void patch(record, { private: !record.private }))}>
                          {m(record.private ? "action_toggle_private_off" : "action_toggle_private_on")}
                        </MenuItem>
                      )}
                      <MenuItem onClick={() => (setMenuFor(null), setEditing({ kind: "remove", record, tracker }))}>
                        {m("action_remove")}
                      </MenuItem>
                    </Menu>
                  </div>
                </div>
                <div className="mt-3 overflow-hidden rounded-xl bg-m-highest p-2 text-m-text">
                  <div className="flex divide-x divide-m-overlay/10 rtl:divide-x-reverse">
                    <button className={cell} onClick={() => setEditing({ kind: "status", record, tracker })}>
                      {status ? statusLabel(status.name) : ""}
                    </button>
                    <button className={cell} onClick={() => setEditing({ kind: "chapters", record, tracker })}>
                      {chapters}
                    </button>
                    {supportsScore && (
                      <button className={cell} onClick={() => setEditing({ kind: "score", record, tracker })}>
                        {record.score !== 0 ? record.displayScore : <span className="opacity-50">{m("score")}</span>}
                      </button>
                    )}
                  </div>
                  {tracker.supportsReadingDates && (
                    <div className="flex divide-x divide-m-overlay/10 border-t border-m-overlay/10 rtl:divide-x-reverse">
                      <button className={cell} onClick={() => setEditing({ kind: "start", record, tracker })}>
                        {fmt(record.startDate) ?? <span className="opacity-50">{m("track_started_reading_date")}</span>}
                      </button>
                      <button className={cell} onClick={() => setEditing({ kind: "finish", record, tracker })}>
                        {fmt(record.finishDate) ?? <span className="opacity-50">{m("track_finished_reading_date")}</span>}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {editing?.kind === "status" && (
        <ChoiceDialog
          title={m("status")}
          options={editing.tracker.statuses.map((s) => ({ value: String(s.value), label: statusLabel(s.name) }))}
          value={String(editing.record.status)}
          onClose={() => setEditing(null)}
          onConfirm={(v) => void patch(editing.record, { status: Number(v) })}
        />
      )}
      {editing?.kind === "score" && (
        <ChoiceDialog
          title={m("score")}
          options={editing.tracker.scores.map((s) => ({ value: s, label: s }))}
          value={editing.record.displayScore}
          onClose={() => setEditing(null)}
          onConfirm={(v) => void patch(editing.record, { scoreString: v })}
        />
      )}
      {editing?.kind === "chapters" && (
        <ChapterNumberDialog record={editing.record} onClose={() => setEditing(null)} onConfirm={(n) => void patch(editing.record, { lastChapterRead: n })} />
      )}
      {(editing?.kind === "start" || editing?.kind === "finish") && (
        <DateDialog
          title={m(editing.kind === "start" ? "track_started_reading_date" : "track_finished_reading_date")}
          value={editing.kind === "start" ? editing.record.startDate : editing.record.finishDate}
          onClose={() => setEditing(null)}
          onConfirm={(ms) => void patch(editing.record, editing.kind === "start" ? { startDate: ms } : { finishDate: ms })}
        />
      )}
      {editing?.kind === "remove" && (
        <RemoveTrackDialog
          tracker={editing.tracker}
          onClose={() => setEditing(null)}
          onConfirm={async (deleteRemote) => {
            try {
              await api.unbindTrack(editing.record.id, deleteRemote);
              await load();
            } catch (e) {
              setError(errMsg(e));
            }
            setEditing(null);
          }}
        />
      )}
      {editing?.kind === "search" && (
        <TrackerSearchDialog
          tracker={editing.tracker}
          initialQuery={editing.record?.title || mangaTitle}
          currentRemoteId={editing.record?.remoteId}
          onClose={() => setEditing(null)}
          onSelect={async (result, isPrivate) => {
            try {
              if (editing.record && editing.record.remoteId !== result.remoteId) await api.unbindTrack(editing.record.id, false);
              await api.bindTrack(mangaId, result.trackerId, result.remoteId, isPrivate);
              await load();
              // Binding may mark chapters the tracker already counted as read.
              await Promise.all([refreshDetail(), loadLibrary()]);
              setEditing(null);
            } catch (e) {
              setError(errMsg(e));
              setEditing(null);
            }
          }}
        />
      )}
    </Dialog>
  );
}

function ChoiceDialog({
  title,
  options,
  value,
  onClose,
  onConfirm,
}: {
  title: string;
  options: { value: string; label: string }[];
  value: string;
  onClose: () => void;
  onConfirm: (v: string) => void;
}) {
  const { m } = useM();
  const [sel, setSel] = useState(value);
  return (
    <Dialog
      title={title}
      onClose={onClose}
      actions={
        <>
          <TextButton onClick={onClose}>{m("action_cancel")}</TextButton>
          <TextButton onClick={() => onConfirm(sel)}>{m("action_ok")}</TextButton>
        </>
      }
    >
      {options.map((o) => (
        <RadioRow key={o.value} label={o.label} selected={sel === o.value} onClick={() => setSel(o.value)} />
      ))}
    </Dialog>
  );
}

function ChapterNumberDialog({ record, onClose, onConfirm }: { record: TrackRecord; onClose: () => void; onConfirm: (n: number) => void }) {
  const { m } = useM();
  const [n, setN] = useState(String(Math.floor(record.lastChapterRead)));
  const max = record.totalChapters > 0 ? record.totalChapters : undefined;
  const valid = n !== "" && Number(n) >= 0 && (max === undefined || Number(n) <= max);
  return (
    <Dialog
      title={m("chapters")}
      onClose={onClose}
      actions={
        <>
          <TextButton onClick={onClose}>{m("action_cancel")}</TextButton>
          <TextButton disabled={!valid} onClick={() => onConfirm(Number(n))}>
            {m("action_ok")}
          </TextButton>
        </>
      }
    >
      <input
        autoFocus
        type="number"
        min={0}
        max={max}
        value={n}
        onChange={(e) => setN(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && valid && onConfirm(Number(n))}
        className="w-full rounded-xl border border-m-overlay/15 bg-m-bg px-3.5 py-2.5 text-center text-lg text-m-text outline-none focus:border-m-primary"
      />
      {max !== undefined && <p className="mt-2 text-center">/ {max}</p>}
    </Dialog>
  );
}

const toInputDate = (ms: number) => {
  if (ms <= 0) return "";
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function DateDialog({ title, value, onClose, onConfirm }: { title: string; value: number; onClose: () => void; onConfirm: (ms: number) => void }) {
  const { m } = useM();
  const [v, setV] = useState(toInputDate(value) || toInputDate(Date.now()));
  return (
    <Dialog
      title={title}
      onClose={onClose}
      actions={
        <>
          {value > 0 && (
            <TextButton danger onClick={() => onConfirm(0)}>
              {m("action_remove")}
            </TextButton>
          )}
          <TextButton onClick={onClose}>{m("action_cancel")}</TextButton>
          <TextButton
            disabled={!v}
            onClick={() => {
              const [y, mo, d] = v.split("-").map(Number);
              onConfirm(new Date(y, mo - 1, d).getTime());
            }}
          >
            {m("action_ok")}
          </TextButton>
        </>
      }
    >
      <input
        type="date"
        value={v}
        onChange={(e) => setV(e.target.value)}
        className="w-full rounded-xl border border-m-overlay/15 bg-m-bg px-3.5 py-2.5 text-m-text outline-none [color-scheme:inherit] focus:border-m-primary"
      />
    </Dialog>
  );
}

function RemoveTrackDialog({ tracker, onClose, onConfirm }: { tracker: Tracker; onClose: () => void; onConfirm: (deleteRemote: boolean) => void }) {
  const { m } = useM();
  const [alsoRemote, setAlsoRemote] = useState(false);
  return (
    <Dialog
      title={`${m("action_remove")} ${tracker.name}?`}
      onClose={onClose}
      actions={
        <>
          <TextButton onClick={onClose}>{m("action_cancel")}</TextButton>
          <TextButton danger onClick={() => onConfirm(alsoRemote)}>
            {m("action_remove")}
          </TextButton>
        </>
      }
    >
      {tracker.supportsTrackDeletion && (
        <CheckboxRow label={m("track_delete_remote_text", tracker.name)} checked={alsoRemote} onChange={setAlsoRemote} />
      )}
    </Dialog>
  );
}

/** Mihon's TrackerSearch: find the entry on a tracker and bind it. */
function TrackerSearchDialog({
  tracker,
  initialQuery,
  currentRemoteId,
  onClose,
  onSelect,
}: {
  tracker: Tracker;
  initialQuery: string;
  currentRemoteId?: string;
  onClose: () => void;
  onSelect: (r: TrackSearchResult, isPrivate: boolean) => Promise<void>;
}) {
  const { m } = useM();
  const [query, setQuery] = useState(initialQuery);
  const [results, setResults] = useState<TrackSearchResult[] | null>(null);
  const [selected, setSelected] = useState<string | null>(currentRemoteId ?? null);
  const [isPrivate, setIsPrivate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = useCallback(
    async (q: string) => {
      setBusy(true);
      setError(null);
      try {
        setResults(await api.searchTracker(tracker.id, q));
      } catch (e) {
        setError(errMsg(e));
        setResults([]);
      } finally {
        setBusy(false);
      }
    },
    [tracker.id],
  );

  useEffect(() => {
    void search(initialQuery);
  }, [search, initialQuery]);

  const chosen = results?.find((r) => r.remoteId === selected);

  return (
    <Dialog
      title={tracker.name}
      onClose={onClose}
      wide
      actions={
        <>
          {tracker.supportsPrivateTracking && (
            <div className="me-auto">
              <CheckboxRow label={m("action_toggle_private_on")} checked={isPrivate} onChange={setIsPrivate} />
            </div>
          )}
          <TextButton onClick={onClose}>{m("action_cancel")}</TextButton>
          <FilledButton disabled={!chosen || busy} onClick={() => chosen && void onSelect(chosen, isPrivate)}>
            {m("action_track")}
          </FilledButton>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void search(query);
        }}
        className="mb-3 flex items-center gap-2 rounded-full bg-m-bg px-4"
      >
        <Search className="size-4 text-m-muted" />
        <input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={m("action_search_hint")}
          className="h-11 flex-1 bg-transparent text-sm text-m-text outline-none select-text"
        />
      </form>
      {busy && (
        <div className="flex justify-center py-6">
          <Loader2 className="size-6 animate-spin text-m-primary" />
        </div>
      )}
      {error && <p className="text-m-error select-text">{error}</p>}
      {!busy && results?.length === 0 && !error && <p className="py-6 text-center">{m("no_results_found")}</p>}
      <div className="space-y-2">
        {!busy &&
          results?.map((r) => (
            <button
              key={r.remoteId}
              onClick={() => setSelected(r.remoteId)}
              className={`flex w-full gap-3 rounded-xl border-2 p-2 text-start ${
                selected === r.remoteId ? "border-m-primary bg-m-pill/40" : "border-transparent hover:bg-m-overlay/5"
              }`}
            >
              {r.coverUrl ? (
                <img src={getProxyUrl(r.coverUrl)} alt="" className="aspect-[2/3] w-16 shrink-0 rounded-lg object-cover" />
              ) : (
                <span className="aspect-[2/3] w-16 shrink-0 rounded-lg bg-m-highest" />
              )}
              <div className="min-w-0 flex-1 space-y-0.5 text-xs">
                <p className="line-clamp-2 text-sm font-medium text-m-text">{r.title}</p>
                {r.publishingType && (
                  <p>
                    <span className="text-m-text">{m("track_type")}:</span> {r.publishingType}
                  </p>
                )}
                {r.startDate && (
                  <p>
                    <span className="text-m-text">{m("label_started")}:</span> {r.startDate}
                  </p>
                )}
                {r.publishingStatus && (
                  <p>
                    <span className="text-m-text">{m("track_status")}:</span> {r.publishingStatus}
                  </p>
                )}
                {r.summary && <p className="line-clamp-2">{r.summary}</p>}
              </div>
            </button>
          ))}
      </div>
    </Dialog>
  );
}
