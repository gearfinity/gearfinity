// The tray: the Gearfinity library (modules, groups, building blocks, the user's own
// assemblies) and every part, with a search box.
import type { LibEntry, TrayPart } from "./types";

export function Pic({ id, className = "h-12 w-12" }: { id: string; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={`/previews/parts/${id}.webp`} alt="" loading="lazy" draggable={false} className={`${className} shrink-0 select-none object-contain`} />
  );
}

export const LIBRARY_TAB = "Assemblies";

const SECTIONS: { tier: LibEntry["tier"]; title: string }[] = [
  { tier: "module", title: "Modules" },
  { tier: "group", title: "Groups" },
  { tier: "block", title: "Building blocks" },
  { tier: "mine", title: "My assemblies" },
];

interface TrayProps {
  parts: TrayPart[];
  library: LibEntry[];
  groups: string[];
  tab: string;
  onTab: (tab: string) => void;
  q: string;
  onQ: (q: string) => void;
  /** label of the item being placed, to mark its tray entry */
  pendingLabel: string | null;
  onPickPart: (id: string) => void;
  onPickAssembly: (e: LibEntry) => void;
  onDeleteMine: (e: LibEntry) => void;
}

export function Tray({ parts, library, groups, tab, onTab, q, onQ, pendingLabel, onPickPart, onPickAssembly, onDeleteMine }: TrayProps) {
  return (
    <div className="order-2 min-w-0 lg:order-1" data-testid="tray">
      <div className="flex gap-2 overflow-x-auto pb-2 text-xs lg:flex-wrap lg:overflow-visible">
        {[LIBRARY_TAB, "All", ...groups].map((g) => (
          <button
            key={g}
            onClick={() => onTab(g)}
            className={`shrink-0 rounded-full px-3 py-1 ${g === tab ? "bg-[#4659BD] text-white" : "border border-white/15 text-white/60 hover:text-white"}`}
          >
            {g}
          </button>
        ))}
      </div>
      {tab !== LIBRARY_TAB && (
        <input
          value={q}
          onChange={(e) => onQ(e.target.value)}
          placeholder="Search parts"
          aria-label="Search parts"
          className="mb-2 mt-1 w-full rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-sm text-white placeholder:text-white/35 focus:border-white/40 focus:outline-none"
        />
      )}
      {tab === LIBRARY_TAB ? (
        <div className="space-y-2 lg:max-h-[62vh] lg:overflow-y-auto lg:pr-1" data-testid="library">
          {SECTIONS.map(({ tier, title }) => {
            const list = library.filter((e) => e.tier === tier);
            if (!list.length) return null;
            return (
              <section key={tier} data-testid={`library-${tier}`}>
                <h3 className="mb-1 mt-1 text-[11px] uppercase tracking-wide text-white/40">{title}</h3>
                <div className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
                  {list.map((e) => (
                    <div key={e.id} className="relative w-48 shrink-0 lg:w-full">
                      <button
                        onClick={() => onPickAssembly(e)}
                        data-testid={tier === "mine" ? `tray-mine-${e.id}` : `tray-group-${e.id}`}
                        title={`${e.doc.name}: ${e.doc.parts.length} parts`}
                        className={`flex h-full w-full items-center gap-2 rounded-lg border px-2 py-2 text-left ${
                          pendingLabel === e.doc.name ? "border-[#7f8cff] bg-[#4659BD]/30" : "border-white/10 bg-white/5 hover:border-white/30"
                        }`}
                      >
                        {tier === "mine" ? (
                          <Pic id={e.doc.parts[0]?.p ?? ""} className="h-12 w-12" />
                        ) : (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={`/previews/assemblies/${e.id}.webp`} alt="" loading="lazy" draggable={false} className="h-12 w-12 shrink-0 select-none object-contain" />
                        )}
                        <span className={`min-w-0 ${tier === "mine" ? "pr-5" : ""}`}>
                          <span className="block truncate text-sm text-white">{e.doc.name}</span>
                          <span className="line-clamp-2 text-xs text-white/45">
                            {e.doc.blurb ?? `${e.doc.parts.length} parts`}
                          </span>
                          {tier === "module" && <span className="block text-[11px] text-white/35">{e.doc.parts.length} parts</span>}
                        </span>
                      </button>
                      {tier === "mine" && (
                        <button
                          onClick={() => onDeleteMine(e)}
                          aria-label={`Delete ${e.doc.name}`}
                          title="Delete from My assemblies"
                          data-testid={`tray-mine-delete-${e.id}`}
                          className="absolute right-1 top-1 rounded px-1.5 text-xs text-white/40 hover:bg-white/10 hover:text-white"
                        >
                          x
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="flex gap-2 overflow-x-auto pb-2 lg:max-h-[62vh] lg:flex-col lg:overflow-y-auto lg:overflow-x-hidden lg:pr-1">
          {parts.map((p) => (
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
      )}
    </div>
  );
}
