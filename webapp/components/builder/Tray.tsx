// The tray: ready-made groups and every part, with a search box.
import type { ModuleDef } from "@/lib/build3d";
import type { TrayPart } from "./types";

export function Pic({ id, className = "h-12 w-12" }: { id: string; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={`/previews/parts/${id}.webp`} alt="" loading="lazy" draggable={false} className={`${className} shrink-0 select-none object-contain`} />
  );
}

interface TrayProps {
  parts: TrayPart[];
  modules: ModuleDef[];
  groups: string[];
  tab: string;
  onTab: (tab: string) => void;
  q: string;
  onQ: (q: string) => void;
  /** label of the item being placed, to mark its tray entry */
  pendingLabel: string | null;
  onPickPart: (id: string) => void;
  onPickModule: (m: ModuleDef) => void;
}

export function Tray({ parts, modules, groups, tab, onTab, q, onQ, pendingLabel, onPickPart, onPickModule }: TrayProps) {
  return (
    <div className="order-2 min-w-0 lg:order-1" data-testid="tray">
      <div className="flex gap-2 overflow-x-auto pb-2 text-xs lg:flex-wrap lg:overflow-visible">
        {["Groups", "All", ...groups].map((g) => (
          <button
            key={g}
            onClick={() => onTab(g)}
            className={`shrink-0 rounded-full px-3 py-1 ${g === tab ? "bg-[#4659BD] text-white" : "border border-white/15 text-white/60 hover:text-white"}`}
          >
            {g}
          </button>
        ))}
      </div>
      {tab !== "Groups" && (
        <input
          value={q}
          onChange={(e) => onQ(e.target.value)}
          placeholder="Search parts"
          aria-label="Search parts"
          className="mb-2 mt-1 w-full rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-sm text-white placeholder:text-white/35 focus:border-white/40 focus:outline-none"
        />
      )}
      <div className="flex gap-2 overflow-x-auto pb-2 lg:max-h-[62vh] lg:flex-col lg:overflow-y-auto lg:overflow-x-hidden lg:pr-1">
        {tab === "Groups"
          ? modules.map((m) => (
              <button
                key={m.id}
                onClick={() => onPickModule(m)}
                data-testid={`tray-group-${m.id}`}
                className={`flex w-44 shrink-0 items-center gap-2 rounded-lg border px-2 py-2 text-left lg:w-full ${
                  pendingLabel === m.name ? "border-[#7f8cff] bg-[#4659BD]/30" : "border-white/10 bg-white/5 hover:border-white/30"
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/previews/groups/${m.id}.webp`} alt="" loading="lazy" draggable={false} className="h-12 w-12 shrink-0 select-none object-contain" />
                <span className="min-w-0">
                  <span className="block text-sm text-white">{m.name}</span>
                  <span className="block text-xs text-white/45">{m.blurb}</span>
                </span>
              </button>
            ))
          : parts.map((p) => (
              <button
                key={p.id}
                onClick={() => onPickPart(p.id)}
                data-testid={`tray-part-${p.id}`}
                title={p.connectors.length ? p.name : `${p.name}: no connectors found yet`}
                className={`flex w-40 shrink-0 items-center gap-2 rounded-lg border px-2 py-1.5 text-left lg:w-full ${
                  pendingLabel === p.id ? "border-[#7f8cff] bg-[#4659BD]/30" : "border-white/10 bg-white/5 hover:border-white/30"
                } ${p.connectors.length ? "" : "opacity-50"}`}
              >
                <Pic id={p.id} className="h-10 w-10" />
                <span className="min-w-0">
                  <span className="block font-mono text-xs text-white">{p.id}</span>
                  <span className="block truncate text-xs text-white/45">{p.name}</span>
                </span>
              </button>
            ))}
      </div>
    </div>
  );
}
