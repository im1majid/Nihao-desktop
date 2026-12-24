import { BookOpenText, Images } from "lucide-react";
import type { ContentKind } from "../lib/novel";
import { useT } from "../store/useAppStore";

/** The Comics / Novels switch of the library and Browse. */
export default function KindTabs({
  value,
  onChange,
  counts,
}: {
  value: ContentKind;
  onChange: (kind: ContentKind) => void;
  counts?: Record<ContentKind, number>;
}) {
  const t = useT();
  const tabs = [
    { id: "comics" as const, label: t("comics"), Icon: Images },
    { id: "novels" as const, label: t("novels"), Icon: BookOpenText },
  ];
  return (
    <div className="flex shrink-0 gap-2 border-b border-m-overlay/5 px-6 py-3" role="tablist">
      {tabs.map(({ id, label, Icon }) => {
        const active = value === id;
        return (
          <button
            key={id}
            role="tab"
            aria-selected={active}
            onClick={() => onChange(id)}
            className={`flex flex-1 items-center justify-center gap-2.5 rounded-xl py-2.5 text-sm font-semibold transition-colors ${
              active ? "bg-m-pill text-m-primary" : "bg-m-surface text-m-muted hover:bg-m-high hover:text-m-text"
            }`}
          >
            <Icon className="size-5" />
            {label}
            {counts && (
              <span className={`rounded-full px-2 py-0.5 text-xs ${active ? "bg-m-primary text-m-on-primary" : "bg-m-high"}`}>
                {counts[id]}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
