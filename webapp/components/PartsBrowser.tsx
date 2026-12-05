"use client";
// Searchable, grouped list of every catalogue part.
import Link from "next/link";
import { useMemo, useState } from "react";

export interface PartCard {
  id: string;
  name: string;
  description: string;
  group: string;
  family: string;
  hasFile: boolean;
  interfaces: string[];
}

export default function PartsBrowser({ parts, groups }: { parts: PartCard[]; groups: string[] }) {
  const [q, setQ] = useState("");
  const [group, setGroup] = useState("All");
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
      <p className="mt-3 text-xs text-white/40" data-testid="parts-count">
        {shown.length} of {parts.length} parts
      </p>
      {groups
        .filter((g) => shown.some((p) => p.group === g))
        .map((g) => (
          <section key={g} className="mt-8">
            <h2 className="text-lg font-medium text-white/80">{g}</h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {shown
                .filter((p) => p.group === g)
                .map((p) => (
                  <Link
                    key={p.id}
                    href={`/parts/${encodeURIComponent(p.id)}`}
                    data-testid="part-card"
                    className="rounded-xl border border-white/10 bg-white/[0.03] p-4 transition hover:border-white/30"
                  >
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
                  </Link>
                ))}
            </div>
          </section>
        ))}
    </div>
  );
}
