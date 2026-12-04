import { AlertCircle, BookOpen, Compass, History, Languages, MoreHorizontal, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import type { ComponentType } from "react";
import type { TKey } from "../i18n";
import { useAppStore, useT } from "../store/useAppStore";
import type { NavTab } from "../types/manga";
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
  } = useAppStore();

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

      <div className="p-2.5">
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
