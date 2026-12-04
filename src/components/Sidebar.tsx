import { AlertCircle, BookOpen, Compass, History, Languages, Loader2, MoreHorizontal, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useEffect, useState, type ComponentType } from "react";
import type { TKey } from "../i18n";
import { api } from "../lib/tauri";
import { useAppStore, useT } from "../store/useAppStore";
import type { EngineStatus, NavTab } from "../types/manga";
import MihonLogo from "./MihonLogo";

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
  } = useAppStore();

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
          return;
        }
        if (s.status === "starting") {
          timer = setTimeout(() => void poll(), 1500);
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
  }, [loadSources, checkSuwayomi]);

  return (
    <aside
      className={`flex shrink-0 flex-col border-e border-white/5 bg-[#1A1F1F] transition-[width] duration-200 ${
        sidebarCollapsed ? "w-[84px]" : "w-56"
      }`}
    >
      <div className={`flex h-14 items-center px-3 ${sidebarCollapsed ? "justify-center" : "justify-between px-4"}`}>
        {!sidebarCollapsed && (
          <div className="flex items-center gap-2.5">
            <MihonLogo className="size-6 text-[#4FD8EB]" />
            <span className="text-base font-semibold tracking-tight text-[#E1E3E3]">Mihon</span>
          </div>
        )}
        <button
          onClick={toggleSidebar}
          className="rounded-full p-2 text-[#899391] transition hover:bg-white/5 hover:text-[#E1E3E3]"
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
                  ? "bg-[#18544E] text-[#4FD8EB]"
                  : !sidebarCollapsed
                    ? "text-[#899391] hover:bg-white/5 hover:text-[#E1E3E3]"
                    : ""
              }`}
            >
              <span
                className={`relative flex items-center justify-center rounded-full transition-colors ${
                  sidebarCollapsed ? "h-8 w-14" : ""
                } ${
                  sidebarCollapsed && active
                    ? "bg-[#18544E] text-[#4FD8EB]"
                    : sidebarCollapsed
                      ? "text-[#899391] group-hover:bg-white/5 group-hover:text-[#E1E3E3]"
                      : ""
                }`}
              >
                <Icon className="size-5 shrink-0" />
                {tab === "more" && (incognitoMode || downloadedOnly) && (
                  <span className="absolute end-1 top-1 size-2 rounded-full bg-[#4FD8EB]" />
                )}
              </span>
              <span
                className={`${sidebarCollapsed ? "text-[11px]" : "text-sm"} font-medium ${
                  active ? "text-[#E1E3E3]" : "text-[#899391] group-hover:text-[#E1E3E3]"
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
          className={`flex items-center rounded-full py-1.5 text-xs text-[#899391] ${
            sidebarCollapsed ? "justify-center" : "gap-2.5 px-3.5"
          }`}
        >
          {engine.status === "starting" ? (
            <Loader2 className="size-3.5 shrink-0 animate-spin text-[#4FD8EB]" />
          ) : (
            <span
              className={`size-2 shrink-0 rounded-full ${
                engine.status === "ready" ? "bg-[#52E0C4]" : "bg-[#F28B82]"
              }`}
            />
          )}
          {!sidebarCollapsed && (
            <span className="truncate">
              {engine.status === "starting"
                ? "Starting engine…"
                : engine.status === "ready"
                  ? "Engine ready"
                  : "Engine error"}
            </span>
          )}
        </div>
        <button
          onClick={() => setLanguage(language === "en" ? "ar" : "en")}
          title="EN / AR"
          className={`flex w-full items-center rounded-full py-2.5 text-sm text-[#899391] transition hover:bg-white/5 hover:text-[#E1E3E3] ${
            sidebarCollapsed ? "flex-col gap-1 text-[11px]" : "gap-3 px-3.5"
          }`}
        >
          <Languages className="size-5 shrink-0 text-[#4FD8EB]" />
          <span>{language === "en" ? "العربية" : "English"}</span>
        </button>
      </div>
    </aside>
  );
}
