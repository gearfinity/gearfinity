"use client";
// Thumbnail / large switch for card previews, remembered per page.
import { useEffect, useState } from "react";

export type PreviewSize = "thumb" | "large";

export function usePreviewSize(key: string, initial: PreviewSize = "thumb") {
  const [size, setSize] = useState<PreviewSize>(initial);
  useEffect(() => {
    const v = localStorage.getItem(`gf-preview-${key}`);
    if (v === "thumb" || v === "large") setSize(v);
  }, [key]);
  const set = (v: PreviewSize) => {
    setSize(v);
    localStorage.setItem(`gf-preview-${key}`, v);
  };
  return [size, set] as const;
}

export default function SizeToggle({ size, onChange }: { size: PreviewSize; onChange: (s: PreviewSize) => void }) {
  return (
    <div className="inline-flex rounded-full border border-white/15 p-0.5 text-xs" role="group" aria-label="Preview size">
      {(["thumb", "large"] as const).map((s) => (
        <button
          key={s}
          onClick={() => onChange(s)}
          aria-pressed={size === s}
          data-testid={`size-${s}`}
          className={`rounded-full px-3 py-1 ${size === s ? "bg-white/15 text-white" : "text-white/55 hover:text-white"}`}
        >
          {s === "thumb" ? "Thumbnail" : "Large"}
        </button>
      ))}
    </div>
  );
}
