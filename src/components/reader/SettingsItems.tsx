// Mihon's presentation-core SettingsItems (HeadingItem, SettingsChipRow, CheckboxItem, SliderItem,
// SettingsIconGrid) as the reader's sheets use them.
import { Check } from "lucide-react";
import type { ComponentType, ReactNode, SVGProps } from "react";
import Slider from "./Slider";

export function HeadingItem({ children }: { children: ReactNode }) {
  return <h4 className="px-6 pb-2 pt-4 text-sm font-semibold text-m-text">{children}</h4>;
}

export function ChipRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="px-6 py-2">
      <p className="pb-2 text-sm text-m-text">{label}</p>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

export function FilterChip({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`flex h-8 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium transition-colors ${
        selected ? "border-transparent bg-m-pill text-m-text" : "border-m-muted/50 text-m-muted hover:bg-m-overlay/5"
      }`}
    >
      {selected && <Check className="-ms-1 size-4" strokeWidth={2.5} />}
      {children}
    </button>
  );
}

export function CheckboxItem({ label, checked, onChange }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      onClick={() => onChange(!checked)}
      className="flex w-full items-center gap-4 px-6 py-2.5 text-start text-sm text-m-text hover:bg-m-overlay/5"
    >
      <span
        className={`flex size-[18px] shrink-0 items-center justify-center rounded-[3px] border-2 ${checked ? "border-m-primary bg-m-primary" : "border-m-muted"}`}
      >
        {checked && <Check className="size-3.5 text-m-on-primary" strokeWidth={3.5} />}
      </span>
      <span className="min-w-0 flex-1">{label}</span>
    </button>
  );
}

export function SliderItem({
  label,
  value,
  min,
  max,
  step = 1,
  valueString,
  onChange,
}: {
  label: ReactNode;
  value: number;
  min: number;
  max: number;
  step?: number;
  valueString?: string;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex items-center gap-4 px-6 py-1.5">
      <div className="w-32 shrink-0">
        <p className="text-sm text-m-text">{label}</p>
        <p className="text-xs text-m-muted">{valueString ?? value}</p>
      </div>
      <Slider value={value} min={min} max={max} step={step} onChange={onChange} label={String(label)} className="flex-1" />
    </div>
  );
}

type Icon = ComponentType<SVGProps<SVGSVGElement>>;

/** SettingsIconGrid + IconToggleButton (ModeSelectionDialog's choices). */
export function IconGrid({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="px-6 py-2">
      <p className="pb-3 text-sm text-m-text">{label}</p>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-2">{children}</div>
    </div>
  );
}

export function IconToggle({ checked, onClick, icon: I, title }: { checked: boolean; onClick: () => void; icon: Icon; title: string }) {
  return (
    <button
      onClick={onClick}
      className={`flex flex-col items-center gap-2 rounded-2xl px-2 py-3 text-center text-xs transition-colors ${
        checked ? "bg-m-pill text-m-primary" : "text-m-text hover:bg-m-overlay/5"
      }`}
    >
      <I className="size-7" />
      <span className="leading-tight">{title}</span>
    </button>
  );
}
