import { useRef, type KeyboardEvent, type PointerEvent } from "react";

/**
 * Material 3 slider as Mihon's reader uses it: a primary active track, dots for each step, and a
 * bar thumb. Vertical sliders run top (min) to bottom (max); `reversed` flips a horizontal one for
 * right-to-left reading.
 */
export default function Slider({
  value,
  min,
  max,
  step = 1,
  onChange,
  onCommit,
  vertical = false,
  reversed = false,
  label,
  className = "",
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  onCommit?: () => void;
  vertical?: boolean;
  reversed?: boolean;
  label?: string;
  className?: string;
}) {
  const track = useRef<HTMLDivElement>(null);
  const span = Math.max(1e-9, max - min);
  const frac = Math.min(1, Math.max(0, (value - min) / span));
  const shown = reversed ? 1 - frac : frac;
  const steps = Math.round(span / step);

  const valueAt = (e: PointerEvent) => {
    const r = track.current!.getBoundingClientRect();
    let f = vertical ? (e.clientY - r.top) / r.height : (e.clientX - r.left) / r.width;
    f = Math.min(1, Math.max(0, f));
    if (reversed) f = 1 - f;
    return Math.min(max, Math.max(min, min + Math.round((f * span) / step) * step));
  };
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    onChange(valueAt(e));
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) onChange(valueAt(e));
  };
  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
      onCommit?.();
    }
  };
  const onKey = (e: KeyboardEvent) => {
    const inc = vertical ? ["ArrowDown", "ArrowRight"] : reversed ? ["ArrowLeft", "ArrowDown"] : ["ArrowRight", "ArrowUp"];
    const dec = vertical ? ["ArrowUp", "ArrowLeft"] : reversed ? ["ArrowRight", "ArrowUp"] : ["ArrowLeft", "ArrowDown"];
    if (inc.includes(e.key)) onChange(Math.min(max, value + step));
    else if (dec.includes(e.key)) onChange(Math.max(min, value - step));
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  // Step dots, as in Compose's Slider with steps; left out when they would crowd together.
  const dots = steps > 0 && steps <= 60 ? Array.from({ length: steps + 1 }, (_, i) => i / steps) : [];
  const pos = (f: number) => `${f * 100}%`;
  const activeFrom = reversed ? shown : 0;
  const activeTo = reversed ? 1 : shown;

  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-orientation={vertical ? "vertical" : "horizontal"}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={onKey}
      className={`relative cursor-pointer touch-none outline-none ${vertical ? "w-8" : "h-8"} ${className}`}
    >
      <div
        ref={track}
        className={`absolute rounded-full bg-m-pill ${vertical ? "inset-y-0 left-1/2 w-1.5 -translate-x-1/2" : "inset-x-0 top-1/2 h-1.5 -translate-y-1/2"}`}
      >
        <div
          className="absolute rounded-full bg-m-primary"
          style={
            vertical
              ? { left: 0, right: 0, top: pos(activeFrom), height: pos(activeTo - activeFrom) }
              : { top: 0, bottom: 0, left: pos(activeFrom), width: pos(activeTo - activeFrom) }
          }
        />
        {dots.map((d) => {
          const active = d >= activeFrom - 1e-6 && d <= activeTo + 1e-6;
          return (
            <span
              key={d}
              className={`absolute size-[3px] rounded-full ${active ? "bg-m-on-primary" : "bg-m-primary"}`}
              style={
                vertical
                  ? { top: `calc(${pos(d)} - 1.5px)`, left: "calc(50% - 1.5px)" }
                  : { left: `calc(${pos(d)} - 1.5px)`, top: "calc(50% - 1.5px)" }
              }
            />
          );
        })}
      </div>
      <span
        className={`pointer-events-none absolute rounded-full bg-m-primary ${vertical ? "left-1/2 h-1 w-6 -translate-x-1/2 -translate-y-1/2" : "top-1/2 h-6 w-1 -translate-x-1/2 -translate-y-1/2"}`}
        style={vertical ? { top: pos(shown) } : { left: pos(shown) }}
      />
    </div>
  );
}
