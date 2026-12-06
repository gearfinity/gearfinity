// The "Selected" section of the right panel.
import type { Placed } from "@/lib/build3d";
import type { ShaftTemplate } from "@/lib/shaft";
import type { Look } from "./BuildScene";
import { LookSwitch } from "./LookSwitch";
import { btn, btnMain, type Adjust, type TrayPart } from "./types";

interface SelectionPanelProps {
  label: string | null;
  /** what the next click in the view will pick */
  hint: string | null;
  canGroup: boolean;
  onGroup: () => void;
  /** the selection is exactly one assembly */
  asmSelected: boolean;
  onUngroup: () => void;
  onRename: () => void;
  /** keep the selected assembly for reuse ("My assemblies" in the tray) */
  onSaveAssembly: () => void;
  moveTargets: { id: string; name: string; depth: number }[];
  onMoveInto: (asmId: string | null) => void;
  single: Placed | null;
  selected: number[];
  adjust: Adjust | null;
  adjustInfo: { turns: number; ends: number; align?: "aligned" | "none" | "n/a" } | null;
  onReAdjust: (which: number, rot: number) => void;
  look: Look | null;
  onLook: (lk: Look) => void;
  /** some but not all parts are selected */
  canIsolate: boolean;
  /** how the rest is shown while isolated, or null */
  isolateMode: "hide" | "ghost" | null;
  onIsolate: (mode: "hide" | "ghost") => void;
  onExitIsolate: () => void;
  onMove: () => void;
  onDelete: () => void;
  parts: Record<string, TrayPart>;
  swapChoices: string[];
  onSwap: (id: string) => void;
  template: ShaftTemplate | undefined;
  limits: [number, number] | null;
  lenText: string;
  onLenText: (v: string) => void;
  onApplyLength: (v: number) => void;
  busy: boolean;
  /** while the build has a run plan: the single selected part's rate, and driving from it */
  run?: { rate: string | null; canDrive: boolean; label: string; onDrive: () => void } | null;
}

export function SelectionPanel(props: SelectionPanelProps) {
  const { label, hint, canGroup, onGroup, asmSelected, onUngroup, onRename, onSaveAssembly, moveTargets, onMoveInto, single, selected, adjust, adjustInfo, onReAdjust, look, onLook, canIsolate, isolateMode, onIsolate, onExitIsolate, onMove, onDelete, parts, swapChoices, onSwap, template, limits, lenText, onLenText, onApplyLength, busy, run } = props;
  return (
    <section className="rounded-xl border border-white/10 bg-white/5 p-3" data-testid="selection">
      <h2 className="text-xs uppercase tracking-wide text-white/40">Selected</h2>
      {!label && <p className="mt-2 text-white/45">Click a part in the build to select it.</p>}
      {label && (
        <>
          <p className="mt-2 text-white" data-testid="selected-label">
            {label}
          </p>
          {hint && <p className="text-xs text-white/45" data-testid="selected-hint">{hint}</p>}
          {adjust && adjustInfo && adjust.uids.some((u) => selected.includes(u)) && (
            <div className="mt-3 flex flex-wrap gap-2">
              <button className={btnMain} disabled={adjustInfo.turns < 2} onClick={() => onReAdjust(adjust.which, adjust.rot + 1)} data-testid="rotate">
                {adjustInfo.align === "aligned" ? "Next alignment" : "Rotate"} ({(adjust.rot % adjustInfo.turns) + 1}/{adjustInfo.turns})
              </button>
              <button className={btn} disabled={adjustInfo.ends < 2} onClick={() => onReAdjust(adjust.which + 1, 0)} data-testid="other-end">
                Other connector ({adjust.which + 1}/{adjustInfo.ends})
              </button>
            </div>
          )}
          {run && (run.rate || run.canDrive) && (
            <div className="mt-3 flex flex-wrap items-center gap-2" data-testid="run-part">
              {run.rate && <span className="text-xs text-white/60" data-testid="run-rate">{run.rate}</span>}
              {run.canDrive && (
                <button className={btn} onClick={run.onDrive} data-testid="run-drive-here">
                  {run.label}
                </button>
              )}
            </div>
          )}
          <LookSwitch value={look} onChange={onLook} className="mt-3" testid="look" />
          {(canIsolate || isolateMode) && (
            <div className="mt-3" data-testid="isolate">
              <div className="text-xs text-white/50">Isolate: show only the selection, and the rest</div>
              <div className="mt-1 flex flex-wrap gap-2">
                <button className={`${btn} ${isolateMode === "hide" ? "border-white/60 text-white" : ""}`} disabled={!canIsolate} onClick={() => onIsolate("hide")} data-testid="isolate-hide">
                  Hide the rest
                </button>
                <button className={`${btn} ${isolateMode === "ghost" ? "border-white/60 text-white" : ""}`} disabled={!canIsolate} onClick={() => onIsolate("ghost")} data-testid="isolate-ghost">
                  Make the rest see-through
                </button>
                {isolateMode && (
                  <button className={btn} onClick={onExitIsolate} data-testid="isolate-exit-panel">
                    Exit isolate
                  </button>
                )}
              </div>
            </div>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button className={btn} onClick={onMove} data-testid="move">
              Move
            </button>
            <button className={btn} onClick={onDelete} data-testid="delete">
              Delete
            </button>
            {canGroup && (
              <button className={btn} onClick={onGroup} title="Group (Ctrl/Cmd+G)" data-testid="group">
                Group
              </button>
            )}
            {asmSelected && (
              <>
                <button className={btn} onClick={onUngroup} title="Ungroup (Ctrl/Cmd+Shift+G)" data-testid="ungroup">
                  Ungroup
                </button>
                <button className={btn} onClick={onRename} title="Rename (F2)" data-testid="rename">
                  Rename
                </button>
                <button className={btn} onClick={onSaveAssembly} title="Keep it in the tray under My assemblies" data-testid="save-assembly">
                  Save as assembly
                </button>
              </>
            )}
          </div>
          {(moveTargets.length > 0 || asmSelected || selected.length > 0) && (
            <label className="mt-3 block text-xs text-white/50">
              Move into
              <select
                className="mt-1 w-full rounded-lg border border-white/15 bg-[#1d2030] px-2 py-1.5 text-sm text-white"
                value=""
                onChange={(e) => e.target.value && onMoveInto(e.target.value === "~top" ? null : e.target.value)}
                data-testid="move-into"
              >
                <option value="">Choose an assembly</option>
                <option value="~top">Top level</option>
                {moveTargets.map((t) => (
                  <option key={t.id} value={t.id}>
                    {"\u00a0\u00a0".repeat(t.depth)}
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {single && swapChoices.length > 0 && (
            <label className="mt-3 block text-xs text-white/50">
              Swap for
              <select
                className="mt-1 w-full rounded-lg border border-white/15 bg-[#1d2030] px-2 py-1.5 text-sm text-white"
                value=""
                onChange={(e) => e.target.value && onSwap(e.target.value)}
                data-testid="swap"
              >
                <option value="">Choose a part</option>
                {swapChoices.map((id) => (
                  <option key={id} value={id}>
                    {id} {parts[id]?.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {single && template && limits && (
            <div className="mt-3" data-testid="shaft-length">
              <label className="block text-xs text-white/50" htmlFor="shaft-len">
                Shaft length, mm ({limits[0]} to {limits[1]}; official {template.length})
              </label>
              <div className="mt-1 flex gap-2">
                <input
                  id="shaft-len"
                  type="number"
                  step="0.5"
                  min={limits[0]}
                  max={limits[1]}
                  value={lenText}
                  onChange={(e) => onLenText(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && onApplyLength(Number(lenText))}
                  className="w-24 rounded-lg border border-white/15 bg-white/5 px-2 py-1.5 text-white"
                  data-testid="shaft-length-input"
                />
                <button className={btn} disabled={busy || !Number.isFinite(Number(lenText))} onClick={() => onApplyLength(Number(lenText))} data-testid="shaft-length-apply">
                  Set length
                </button>
              </div>
              <p className="mt-1 text-xs text-white/40">Both ends stay as designed. The joined end stays put.</p>
            </div>
          )}
        </>
      )}
    </section>
  );
}
