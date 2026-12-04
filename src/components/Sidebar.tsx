import { BookOpen, Bell, ChevronLeft, Compass, History, Languages, Settings } from "lucide-react";
import type { ComponentType } from "react";
import type { NavTab } from "../types/manga";
import { useAppStore, useT } from "../store/useAppStore";
import type { TKey } from "../i18n";

const ITEMS: { tab: NavTab; key: TKey; Icon: ComponentType<{ className?: string }> }[] = [
  { tab: "library", key: "library", Icon: BookOpen },
  { tab: "updates", key: "updates", Icon: Bell },
  { tab: "history", key: "history", Icon: History },
  { tab: "browse", key: "browse", Icon: Compass },
  { tab: "settings", key: "settings", Icon: Settings },
];

export default function Sidebar() {
  const t = useT();
  const { activeTab, setTab, sidebarCollapsed, toggleSidebar, language, setLanguage } = useAppStore();

  return (
    <aside
      className={`flex shrink-0 flex-col border-e border-white/5 bg-[#0e1118] transition-[width] duration-200 ${
        sidebarCollapsed ? "w-16" : "w-56"
      }`}
    >
      <div className="flex h-14 items-center justify-between px-4">
        {!sidebarCollapsed && <span className="text-lg font-semibold tracking-tight text-indigo-300">Mihon</span>}
        <button
          onClick={toggleSidebar}
          className="rounded-md p-1.5 text-zinc-400 hover:bg-white/5 hover:text-zinc-100"
          aria-label="Toggle sidebar"
        >
          <ChevronLeft
            className={`size-5 transition-transform rtl:rotate-180 ${sidebarCollapsed ? "rotate-180 rtl:rotate-0" : ""}`}
          />
        </button>
      </div>

      <nav className="flex flex-1 flex-col gap-1 px-2">
        {ITEMS.map(({ tab, key, Icon }) => {
          const active = activeTab === tab;
          return (
            <button
              key={tab}
              onClick={() => setTab(tab)}
              title={t(key)}
              className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors ${
                active ? "bg-indigo-500/15 text-indigo-200" : "text-zinc-400 hover:bg-white/5 hover:text-zinc-100"
              }`}
            >
              <Icon className="size-5 shrink-0" />
              {!sidebarCollapsed && <span>{t(key)}</span>}
            </button>
          );
        })}
      </nav>

      <button
        onClick={() => setLanguage(language === "en" ? "ar" : "en")}
        title="EN / AR"
        className="m-2 flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-zinc-400 hover:bg-white/5 hover:text-zinc-100"
      >
        <Languages className="size-5 shrink-0" />
        {!sidebarCollapsed && <span>{language === "en" ? "العربية" : "English"}</span>}
      </button>
    </aside>
  );
}

