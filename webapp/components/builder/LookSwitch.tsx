// Shown / Transparent / Hidden switch, used in the Selected panel and on every parts row.
import type { ReactNode } from "react";
import type { Look } from "./BuildScene";

export const LOOKS: { lk: Look; label: string; icon: ReactNode }[] = [
  {
    lk: "solid",
    label: "Shown",
    icon: (
      <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
    ),
  },
  {
    lk: "ghost",
    label: "Transparent",
    icon: (
      <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="3 2.5">
        <rect x="4" y="4" width="16" height="16" rx="3" />
      </svg>
    ),
  },
  {
    lk: "hidden",
    label: "Hidden",
    icon: (
      <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M2 12s3.5-7 10-7c2 0 3.7.6 5.1 1.5M22 12s-3.5 7-10 7c-2 0-3.7-.6-5.1-1.5" />
        <path d="M3 3l18 18" />
      </svg>
    ),
  },
];

/** Shown / Transparent / Hidden; value null means the parts differ */
export function LookSwitch({ value, onChange, compact = false, className = "", testid }: { value: Look | null; onChange: (lk: Look) => void; compact?: boolean; className?: string; testid: string }) {
  return (
    <div role="group" aria-label="Visibility" className={`${compact ? "inline-flex" : "flex w-full"} overflow-hidden rounded-lg border border-white/15 ${className}`} data-testid={testid} data-value={value ?? "mixed"}>
      {LOOKS.map(({ lk, label, icon }) => (
        <button
          key={lk}
          title={label}
          aria-label={label}
          aria-pressed={value === lk}
          onClick={() => onChange(lk)}
          data-testid={`${testid}-${lk}`}
          className={`flex items-center justify-center ${compact ? "px-1.5 py-1" : "min-w-0 flex-1 flex-col gap-0.5 px-1 py-1.5 text-xs"} ${
            value === lk ? "bg-[#4659BD] text-white" : "text-white/60 hover:bg-white/10 hover:text-white"
          } ${lk !== "solid" ? "border-l border-white/15" : ""}`}
        >
          {icon}
          {!compact && label}
        </button>
      ))}
    </div>
  );
}
