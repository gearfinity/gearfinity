// The "Parts in this build" section of the right panel: the assembly tree, and the
// totals list (one row per part, the printing list the download uses).
import Link from "next/link";
import type { ReactNode } from "react";
import type { CustomShaft } from "@/lib/build3d";
import type { Look } from "./BuildScene";
import { LookSwitch } from "./LookSwitch";
import { btn, btnMain } from "./types";

export interface BomRow {
  id: string;
  name: string;
  qty: number;
  custom?: CustomShaft;
  file: string;
  uids: number[];
}

interface PartsPanelProps {
  /** the tree view, drawn by BuildTree */
  tree: ReactNode;
  view: "tree" | "totals";
  onView: (v: "tree" | "totals") => void;
  rows: BomRow[];
  selected: number[];
  lookOf: (uids: number[]) => Look | null;
  onLook: (uids: number[], lk: Look) => void;
  onSelect: (uids: number[]) => void;
  anyLook: boolean;
  onShowAll: () => void;
  pinsNeeded: number;
  onAddPins: () => void;
  onDownload: () => void;
  busy: boolean;
}

export function PartsPanel({ tree, view, onView, rows, selected, lookOf, onLook, onSelect, anyLook, onShowAll, pinsNeeded, onAddPins, onDownload, busy }: PartsPanelProps) {
  return (
    <section className="rounded-xl border border-white/10 bg-white/5 p-3" data-testid="parts-list">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs uppercase tracking-wide text-white/40">Parts in this build</h2>
        {anyLook && (
          <button className="text-xs text-[#9aa8ff] hover:underline" onClick={onShowAll} data-testid="show-all-parts">
            Show all
          </button>
        )}
      </div>
      {rows.length > 0 && (
        <div role="tablist" aria-label="List view" className="mt-2 inline-flex overflow-hidden rounded-lg border border-white/15 text-xs">
          {(
            [
              ["tree", "Tree"],
              ["totals", "Totals"],
            ] as const
          ).map(([v, label]) => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v}
              onClick={() => onView(v)}
              data-testid={`parts-tab-${v}`}
              className={`px-2.5 py-1 ${view === v ? "bg-[#4659BD] text-white" : "text-white/60 hover:bg-white/10 hover:text-white"} ${v === "totals" ? "border-l border-white/15" : ""}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {!rows.length && <p className="mt-2 text-white/45">Nothing yet.</p>}
      {view === "tree" && tree}
      <ul className={`mt-2 max-h-[40vh] space-y-1 overflow-y-auto lg:max-h-[46vh] ${view === "totals" ? "" : "hidden"}`}>
        {rows.map((r) => (
          <li
            key={`${r.id}~${r.custom?.length ?? ""}`}
            className={`flex items-center justify-between gap-2 rounded px-1 ${r.uids.every((u) => selected.includes(u)) ? "bg-[#4659BD]/25" : ""}`}
            data-testid="bom-row"
            data-look={lookOf(r.uids) ?? "mixed"}
          >
            <span className={`min-w-0 flex-1 py-0.5 leading-tight ${lookOf(r.uids) === "hidden" ? "opacity-45" : ""}`}>
              <Link href={`/parts/${r.id}`} className="font-mono text-xs text-[#9aa8ff] hover:underline">
                {r.id}
              </Link>{" "}
              <button className="inline text-left text-white/60 hover:text-white" title="Select these in the build" onClick={() => onSelect(r.uids)} data-testid="bom-row-select">
                {r.name}
                {r.custom ? `, ${r.custom.length} mm` : ""}
              </button>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              <span className="text-white">x{r.qty}</span>
              <LookSwitch value={lookOf(r.uids)} onChange={(lk) => onLook(r.uids, lk)} compact testid="bom-look" />
            </span>
          </li>
        ))}
      </ul>
      {pinsNeeded > 0 && (
        <div className="mt-3 rounded-lg border border-white/10 bg-white/5 p-2 text-xs text-white/60" data-testid="pins-needed">
          Joined faces still need {pinsNeeded} pins.
          <button className={`${btn} mt-2 block`} onClick={onAddPins} data-testid="add-pins">
            Add the pins
          </button>
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button className={btnMain} disabled={!rows.length || busy} onClick={onDownload} data-testid="download">
          Download STLs (zip)
        </button>
      </div>
    </section>
  );
}
