"use client";
// Searchable, grouped list of every catalogue part.
import Link from "next/link";
import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import SizeToggle, { usePreviewSize } from "./SizeToggle";

const MeshViewer = dynamic(() => import("./viewer/MeshViewer"), { ssr: false });

export interface PartCard {
  id: string;
  name: string;
  description: string;
  group: string;
  family: string;
  hasFile: boolean;
  file: string | null;
  interfaces: string[];
}

export default function PartsBrowser({ parts, groups }: { parts: PartCard[]; groups: string[] }) {
  const [q, setQ] = useState("");
  const [group, setGroup] = useState("All");
  const [size, setSize] = usePreviewSize("parts");
  // one live 3D view at a time; the rest stay pictures
  const [spinning, setSpinning] = useState<string | null>(null);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return parts.filter(
      (p) =>
        (group === "All" || p.group === group) &&
        (!s || `${p.id} ${p.name} ${p.description} ${p.family}`.toLowerCase().includes(s)),
    );
  }, [parts, q, group]);

  return (
    <div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search by ID, name or description"
          aria-label="Search parts"
          className="w-full rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm text-white placeholder:text-white/35 focus:border-white/40 focus:outline-none sm:max-w-sm"
        />
        <div className="flex flex-wrap gap-2">
          {["All", ...groups].map((g) => (
            <button
              key={g}
              onClick={() => setGroup(g)}
              className={`rounded-full px-3 py-1 text-xs ${
                g === group ? "bg-[#4659BD] text-white" : "border border-white/15 text-white/60 hover:text-white"
              }`}
            >
              {g}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-3 flex items-center justify-between gap-3">
        <p className="text-xs text-white/40" data-testid="parts-count">
          {shown.length} of {parts.length} parts
        </p>
        <SizeToggle size={size} onChange={setSize} />
      </div>
      {groups
        .filter((g) => shown.some((p) => p.group === g))
        .map((g) => (
          <section key={g} className="mt-8">
            <h2 className="text-lg font-medium text-white/80">{g}</h2>
            <div className={`mt-3 grid gap-3 ${size === "large" ? "sm:grid-cols-2" : "sm:grid-cols-2 lg:grid-cols-3"}`}>
              {shown
                .filter((p) => p.group === g)
                .map((p) => (
                  <Link
                    key={p.id}
                    href={`/parts/${encodeURIComponent(p.id)}`}
                    data-testid="part-card"
                    className={`flex rounded-xl border border-white/10 bg-white/[0.03] p-4 transition hover:border-white/30 ${
                      size === "large" ? "flex-col gap-3" : "flex-row items-start gap-4"
                    }`}
                  >
                    {p.hasFile && (
                      <div
                        className={`relative shrink-0 overflow-hidden rounded-lg bg-[#15171c] ${
                          size === "large" ? "aspect-[4/3] w-full" : "h-20 w-20"
                        }`}
                      >
                        {size === "large" && spinning === p.id && p.file ? (
                          <div onClick={(e) => e.preventDefault()} className="h-full w-full">
                            <MeshViewer url={p.file} className="h-full w-full" />
                          </div>
                        ) : (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={`/previews/parts/${encodeURIComponent(p.id)}.webp`}
                            alt={`3D view of ${p.name}`}
                            loading="lazy"
                            data-testid="part-preview"
                            className="h-full w-full object-contain"
                          />
                        )}
                        {size === "large" && (
                          <button
                            onClick={(e) => {
                              e.preventDefault();
                              setSpinning(spinning === p.id ? null : p.id);
                            }}
                            className="absolute bottom-2 right-2 rounded-full bg-black/50 px-2.5 py-1 text-[11px] text-white/80 hover:bg-black/70"
                          >
                            {spinning === p.id ? "Stop" : "Rotate in 3D"}
                          </button>
                        )}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-mono text-sm text-[#9aa8ff]">{p.id}</span>
                      {!p.hasFile && <span className="text-[10px] text-white/35">no file yet</span>}
                    </div>
                    <div className="mt-1 text-sm font-medium text-white">{p.name}</div>
                    <div className="mt-1 line-clamp-2 text-xs text-white/50">{p.description}</div>
                    {p.interfaces.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {p.interfaces.map((i) => (
                          <span key={i} className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-white/50">
                            {i}
                          </span>
                        ))}
                      </div>
                    )}
                    </div>
                  </Link>
                ))}
            </div>
          </section>
        ))}
    </div>
  );
}
