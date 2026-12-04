interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel?: string;
}

/** Material 3 toggle switch matching Mihon Dark Teal tokens. */
export default function Switch({ checked, onChange, ariaLabel }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!checked);
      }}
      className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border-2 transition-colors ${
        checked ? "border-[#4FD8EB] bg-[#4FD8EB]" : "border-[#899391] bg-[#283131]"
      }`}
    >
      <span
        className={`pointer-events-none inline-block rounded-full transition-all ${
          checked
            ? "size-5 translate-x-5.5 bg-[#00363D] rtl:-translate-x-5.5"
            : "size-3.5 translate-x-1 bg-[#899391] rtl:-translate-x-1"
        }`}
      />
    </button>
  );
}

