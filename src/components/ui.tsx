import { Check, Minus, X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { useAppStore, useM, type TriState } from "../store/useAppStore";

/** Material 3 alert dialog (Mihon's AlertDialog): title, content, text buttons on the end. */
export function Dialog({
  title,
  children,
  onClose,
  actions,
  wide = false,
}: {
  title?: ReactNode;
  children?: ReactNode;
  onClose: () => void;
  actions?: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onMouseDown={onClose}>
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className={`flex max-h-[85vh] w-full flex-col rounded-[28px] bg-m-high p-6 shadow-2xl ${wide ? "max-w-2xl" : "max-w-md"}`}
      >
        {title && <h2 className="mb-4 text-xl text-m-text">{title}</h2>}
        <div className="min-h-0 flex-1 overflow-y-auto text-sm text-m-muted">{children}</div>
        {actions && <div className="mt-6 flex flex-wrap justify-end gap-2">{actions}</div>}
      </div>
    </div>
  );
}

export function TextButton({
  children,
  onClick,
  disabled,
  danger,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`rounded-full px-3 py-2 text-sm font-medium hover:bg-m-overlay/5 disabled:opacity-40 ${danger ? "text-m-error" : "text-m-primary"}`}
    >
      {children}
    </button>
  );
}

export function FilledButton({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="rounded-full bg-m-primary px-5 py-2 text-sm font-semibold text-m-on-primary hover:opacity-90 disabled:opacity-40"
    >
      {children}
    </button>
  );
}

/** A popup menu anchored under its trigger (Mihon's DropdownMenu). */
export function Menu({
  open,
  onClose,
  children,
  align = "end",
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  align?: "start" | "end";
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    setTimeout(() => window.addEventListener("mousedown", onDown));
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div
      ref={ref}
      className={`absolute top-full z-40 mt-1 min-w-48 overflow-hidden rounded-xl bg-m-highest py-2 shadow-2xl ${align === "end" ? "end-0" : "start-0"}`}
    >
      {children}
    </div>
  );
}

export function MenuItem({ children, onClick, icon }: { children: ReactNode; onClick: () => void; icon?: ReactNode }) {
  return (
    <button onClick={onClick} className="flex w-full items-center gap-3 px-4 py-2.5 text-start text-sm text-m-text hover:bg-m-overlay/5">
      {icon}
      {children}
    </button>
  );
}

/** Mihon's TriStateItem: off → include (check) → exclude (cross). */
export function TriStateRow({ label, state, onChange }: { label: string; state: TriState; onChange: (s: TriState) => void }) {
  return (
    <button
      onClick={() => onChange(((state + 1) % 3) as TriState)}
      className="flex w-full items-center gap-4 px-6 py-3 text-start text-sm text-m-text hover:bg-m-overlay/5"
    >
      <span
        className={`flex size-5 items-center justify-center rounded-[4px] border-2 ${
          state === 0 ? "border-m-muted" : state === 1 ? "border-m-primary bg-m-primary" : "border-m-error bg-m-error"
        }`}
      >
        {state === 1 && <Check className="size-4 text-m-on-primary" strokeWidth={3} />}
        {state === 2 && <X className="size-4 text-m-bg" strokeWidth={3} />}
      </span>
      {label}
    </button>
  );
}

export function CheckboxRow({ label, checked, onChange }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      onClick={() => onChange(!checked)}
      className="flex w-full items-center gap-4 px-2 py-2.5 text-start text-sm text-m-text hover:bg-m-overlay/5"
    >
      <span
        className={`flex size-5 shrink-0 items-center justify-center rounded-[4px] border-2 ${checked ? "border-m-primary bg-m-primary" : "border-m-muted"}`}
      >
        {checked && <Check className="size-4 text-m-on-primary" strokeWidth={3} />}
      </span>
      <span className="min-w-0 flex-1">{label}</span>
    </button>
  );
}

export function IndeterminateBox() {
  return (
    <span className="flex size-5 items-center justify-center rounded-[4px] border-2 border-m-primary bg-m-primary">
      <Minus className="size-4 text-m-on-primary" strokeWidth={3} />
    </span>
  );
}

export function RadioRow({ label, selected, onClick }: { label: ReactNode; selected: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex w-full items-center gap-4 px-2 py-2.5 text-start text-sm text-m-text hover:bg-m-overlay/5">
      <span className={`flex size-5 shrink-0 items-center justify-center rounded-full border-2 ${selected ? "border-m-primary" : "border-m-muted"}`}>
        {selected && <span className="size-2.5 rounded-full bg-m-primary" />}
      </span>
      <span className="min-w-0 flex-1">{label}</span>
    </button>
  );
}

/** Answers `askConfirm` from the store. */
export function ConfirmHost() {
  const req = useAppStore((s) => s.confirmRequest);
  const resolve = useAppStore((s) => s.resolveConfirm);
  const { m } = useM();
  if (!req) return null;
  return (
    <Dialog
      title={req.title}
      onClose={() => resolve(false)}
      actions={
        <>
          <TextButton onClick={() => resolve(false)}>{m("action_cancel")}</TextButton>
          <TextButton onClick={() => resolve(true)}>{m("action_ok")}</TextButton>
        </>
      }
    >
      <p className="text-m-text">{req.message}</p>
    </Dialog>
  );
}
