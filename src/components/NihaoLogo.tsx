import { useId } from "react";

/**
 * The Nihao app logo: a white "N" whose left stem is a bookmark, on a warm amber → coral → violet
 * squircle, with a small sparkle. Same artwork as `src-tauri/icons/nihao.svg` (the app icon).
 */
export default function NihaoLogo({ className = "size-16" }: { className?: string }) {
  const id = useId();
  const bg = `nihao-bg-${id}`;
  return (
    <svg viewBox="48 48 928 928" className={className} aria-hidden>
      <defs>
        <linearGradient id={bg} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FFB347" />
          <stop offset="0.45" stopColor="#F2546B" />
          <stop offset="1" stopColor="#6B3FD9" />
        </linearGradient>
      </defs>
      <rect x="48" y="48" width="928" height="928" rx="232" fill={`url(#${bg})`} />
      <g fill="#FFFFFF">
        <path d="M276 262 H420 V770 L348 712 L276 770 Z" />
        <path d="M276 262 H420 L748 690 H604 Z" />
        <rect x="604" y="262" width="144" height="500" rx="72" />
      </g>
      <path fill="#FFF3C4" d="M812 196 Q824 264 892 276 Q824 288 812 356 Q800 288 732 276 Q800 264 812 196 Z" />
    </svg>
  );
}
