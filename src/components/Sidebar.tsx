import { AlertCircle, BookOpen, Compass, History, Languages, Loader2, MoreHorizontal, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useEffect, useState, type ComponentType } from "react";
import type { TKey } from "../i18n";
import { api } from "../lib/tauri";
import { useAppStore, useT } from "../store/useAppStore";
import type { EngineStatus, NavTab } from "../types/manga";
import NihaoLogo from "./NihaoLogo";

const ITEMS: { tab: NavTab; key: TKey; Icon: ComponentType<{ className?: string }> }[] = [
  { tab: "library", key: "library", Icon: BookOpen },
  { tab: "updates", key: "updates", Icon: AlertCircle },
  { tab: "history", key: "history", Icon: History },
  { tab: "browse", key: "browse", Icon: Compass },
  { tab: "more", key: "more", Icon: MoreHorizontal },
];

export default function Sidebar() {
  const t = useT();
  const {
    activeTab,
    setTab,
    sidebarCollapsed,
    toggleSidebar,
    language,
    setLanguage,
    downloadedOnly,
    incognitoMode,
    loadSources,
    checkSuwayomi,
    checkExtensionUpdates,
  } = useAppStore();
  const extUpdates = useAppStore((s) => (s.extensionsPayload?.installed ?? []).filter((e) => e.hasUpdate).length);

  const [engine, setEngine] = useState<EngineStatus>({ status: "starting", message: null });

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const poll = async () => {
      try {
        const s = await api.getEngineStatus();
        if (!active) return;
        setEngine(s);
        if (s.status === "ready") {
          void loadSources();
          void checkSuwayomi();
          void checkExtensionUpdates();
          return;
        }
        // Keep polling while starting, during first-run setup, and after a setup error
        // (the setup screen's Retry restarts it).
        if (s.status === "starting" || s.status === "setup" || s.status === "setup_error") {
          timer = setTimeout(() => void poll(), s.status === "setup" ? 500 : 1500);
        }
      } catch {
        if (active) timer = setTimeout(() => void poll(), 2000);
      }
    };

    void poll();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [loadSources, checkSuwayomi, checkExtensionUpdates]);

  return (
    <aside
      className={`flex shrink-0 flex-col border-e border-m-overlay/5 bg-m-surface transition-[width] duration-200 ${
        sidebarCollapsed ? "w-[84px]" : "w-56"
      }`}
    >
      <div className={`flex h-14 items-center px-3 ${sidebarCollapsed ? "justify-center" : "justify-between px-4"}`}>
        {!sidebarCollapsed && (
          <div className="flex items-center gap-2.5">
            <NihaoLogo className="size-6 text-m-primary" />
            <span className="text-base font-semibold tracking-tight text-m-text">Nihao</span>
          </div>
        )}
        <button
          onClick={toggleSidebar}
          className="rounded-full p-2 text-m-muted transition hover:bg-m-overlay/5 hover:text-m-text"
          aria-label="Toggle navigation rail"
        >
          {sidebarCollapsed ? (
            <PanelLeftOpen className="size-5 rtl:rotate-180" />
          ) : (
            <PanelLeftClose className="size-5 rtl:rotate-180" />
          )}
        </button>
      </div>

      <nav className="flex flex-1 flex-col gap-1.5 px-2.5 pt-2">
        {ITEMS.map(({ tab, key, Icon }) => {
          const active = activeTab === tab;
          return (
            <button
              key={tab}
              onClick={() => setTab(tab)}
              title={t(key)}
              className={`group flex items-center transition-colors ${
                sidebarCollapsed ? "flex-col gap-1 py-1.5" : "gap-3 rounded-full px-3.5 py-2.5"
              } ${
                !sidebarCollapsed && active
                  ? "bg-m-pill text-m-primary"
                  : !sidebarCollapsed
                    ? "text-m-muted hover:bg-m-overlay/5 hover:text-m-text"
                    : ""
              }`}
            >
              <span
                className={`relative flex items-center justify-center rounded-full transition-colors ${
                  sidebarCollapsed ? "h-8 w-14" : ""
                } ${
                  sidebarCollapsed && active
                    ? "bg-m-pill text-m-primary"
                    : sidebarCollapsed
                      ? "text-m-muted group-hover:bg-m-overlay/5 group-hover:text-m-text"
                      : ""
                }`}
              >
                <Icon className="size-5 shrink-0" />
                {tab === "browse" && extUpdates > 0 && (
                  <span className="absolute -end-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-m-primary px-1 text-[10px] font-semibold text-m-on-primary">
                    {extUpdates}
                  </span>
                )}
                {tab === "more" && (incognitoMode || downloadedOnly) && (
                  <span className="absolute end-1 top-1 size-2 rounded-full bg-m-primary" />
                )}
              </span>
              <span
                className={`${sidebarCollapsed ? "text-[11px]" : "text-sm"} font-medium ${
                  active ? "text-m-text" : "text-m-muted group-hover:text-m-text"
                }`}
              >
                {t(key)}
              </span>
            </button>
          );
        })}
      </nav>

      <div className="space-y-1 p-2.5">
        <div
          title={engine.message ?? (engine.status === "ready" ? "Engine ready" : "Starting engine…")}
          className={`flex items-center rounded-full py-1.5 text-xs text-m-muted ${
            sidebarCollapsed ? "justify-center" : "gap-2.5 px-3.5"
          }`}
        >
          {engine.status === "starting" || engine.status === "setup" ? (
            <Loader2 className="size-3.5 shrink-0 animate-spin text-m-primary" />
          ) : (
            <span
              className={`size-2 shrink-0 rounded-full ${
                engine.status === "ready" ? "bg-m-primary-alt" : "bg-m-error"
              }`}
            />
          )}
          {!sidebarCollapsed && (
            <span className="truncate">
              {engine.status === "starting"
                ? "Starting engine…"
                : engine.status === "setup"
                  ? "Setting up engine…"
                  : engine.status === "ready"
                    ? "Engine ready"
                    : "Engine error"}
            </span>
          )}
        </div>
        <button
          onClick={() => setLanguage(language === "en" ? "ar" : "en")}
          title="EN / AR"
          className={`flex w-full items-center rounded-full py-2.5 text-sm text-m-muted transition hover:bg-m-overlay/5 hover:text-m-text ${
            sidebarCollapsed ? "flex-col gap-1 text-[11px]" : "gap-3 px-3.5"
          }`}
        >
          <Languages className="size-5 shrink-0 text-m-primary" />
          <span>{language === "en" ? "العربية" : "English"}</span>
        </button>
      </div>
    </aside>
  );
}
