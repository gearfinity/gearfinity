// The assembly tree in "Parts in this build": assemblies, sub-assemblies and parts,
// SolidWorks style. Rows come from lib/tree visibleRows(); this file only draws
// them and turns clicks and keys into calls back to the builder.
import Link from "next/link";
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import type { Row } from "@/lib/tree";
import type { Look } from "./BuildScene";
import { LookSwitch } from "./LookSwitch";

export type SelectMode = "replace" | "toggle" | "range";
export type RowAction = "rename" | "dissolve" | "delete";

interface BuildTreeProps {
  rows: Row[];
  parts: Record<string, { name: string }>;
  selected: Set<number>;
  /** the row the pointer is over, or the deepest visible row holding the part hovered in the view */
  hoverKey: string | null;
  lookOf: (uids: number[]) => Look | null;
  onLook: (uids: number[], lk: Look) => void;
  onSelect: (uids: number[], mode: SelectMode, rowKey: string) => void;
  onHover: (uids: number[] | null, rowKey: string | null) => void;
  onToggleOpen: (key: string) => void;
  /** assembly being renamed, if any */
  renaming: string | null;
  onRenaming: (asmId: string | null) => void;
  onRename: (asmId: string, name: string) => void;
  onMenu: (row: Row, action: RowAction) => void;
  /** bumps when the selection came from the 3D view: the selected row scrolls into view */
  scrollTick: number;
}

const INDENT = 12;
const MAX_INDENT_LEVELS = 5;

const uidsOf = (r: Row) => (r.kind === "part" ? [r.uid] : r.uids);

function Caret({ open, onClick }: { open: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={open ? "Collapse" : "Expand"}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      data-testid="row-caret"
      className="flex h-4 w-4 shrink-0 items-center justify-center text-white/50 hover:text-white"
    >
      <svg aria-hidden viewBox="0 0 12 12" className={`h-3 w-3 transition-transform ${open ? "rotate-90" : ""}`} fill="currentColor">
        <path d="M4 2l5 4-5 4z" />
      </svg>
    </button>
  );
}

export function BuildTree(props: BuildTreeProps) {
  const { rows, parts, selected, hoverKey, lookOf, onLook, onSelect, onHover, onToggleOpen, renaming, onRenaming, onRename, onMenu, scrollTick } = props;
  const box = useRef<HTMLDivElement>(null);
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [menuKey, setMenuKey] = useState<string | null>(null);
  const focusIdx = Math.max(0, rows.findIndex((r) => r.key === focusKey));

  // a selection made in the 3D view brings its row into sight (never on hover)
  useEffect(() => {
    if (!scrollTick) return;
    box.current?.querySelector<HTMLElement>("[data-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [scrollTick]);

  const focusRow = (i: number) => {
    const r = rows[Math.max(0, Math.min(rows.length - 1, i))];
    if (!r) return;
    setFocusKey(r.key);
    box.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(r.key)}"]`)?.focus();
  };

  const onKey = (e: KeyboardEvent, r: Row, i: number) => {
    if ((e.target as HTMLElement).tagName === "INPUT") return;
    const hasKids = r.kind !== "part";
    const open = r.kind !== "part" && r.open;
    switch (e.key) {
      case "ArrowDown":
        focusRow(i + 1);
        break;
      case "ArrowUp":
        focusRow(i - 1);
        break;
      case "ArrowRight":
        if (hasKids && !open) onToggleOpen(r.key);
        else if (hasKids) focusRow(i + 1);
        else return;
        break;
      case "ArrowLeft":
        if (hasKids && open) onToggleOpen(r.key);
        else {
          // step out to the parent row
          for (let j = i - 1; j >= 0; j--) {
            if (rows[j].depth < r.depth) {
              focusRow(j);
              break;
            }
          }
        }
        break;
      case "Enter":
      case " ":
        onSelect(uidsOf(r), e.metaKey || e.ctrlKey ? "toggle" : e.shiftKey ? "range" : "replace", r.key);
        break;
      case "F2":
        if (r.kind === "asm") onRenaming(r.id);
        else return;
        break;
      case "Delete":
      case "Backspace":
        onMenu(r, "delete");
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  const click = (e: MouseEvent, r: Row) => {
    onSelect(uidsOf(r), e.metaKey || e.ctrlKey ? "toggle" : e.shiftKey ? "range" : "replace", r.key);
    setFocusKey(r.key);
  };

  return (
    <div
      ref={box}
      role="tree"
      aria-label="Parts in this build"
      className="-mx-1 mt-2 max-h-[40vh] overflow-y-auto overflow-x-hidden lg:max-h-[46vh]"
      data-testid="build-tree"
      onMouseLeave={() => onHover(null, null)}
    >
      {rows.map((r, i) => {
        const uids = uidsOf(r);
        const nSel = uids.filter((u) => selected.has(u)).length;
        const isSel = nSel === uids.length && uids.length > 0;
        const partial = !isSel && nSel > 0;
        const lk = lookOf(uids);
        const hov = hoverKey === r.key;
        const indent = Math.min(r.depth, MAX_INDENT_LEVELS) * INDENT;
        const hasKids = r.kind !== "part";
        const common = {
          role: "treeitem",
          "aria-level": r.depth + 1,
          "aria-selected": isSel,
          "aria-expanded": hasKids ? r.open : undefined,
          tabIndex: i === focusIdx ? 0 : -1,
          "data-key": r.key,
          "data-hover": hov ? "true" : "false",
          "data-selected": isSel ? "true" : "false",
          "data-partial": partial ? "true" : undefined,
          onKeyDown: (e: KeyboardEvent) => onKey(e, r, i),
          onFocus: () => setFocusKey(r.key),
          onMouseEnter: () => onHover(uids, r.key),
          onClick: (e: MouseEvent) => click(e, r),
        } as const;
        const rowCls = `group flex min-h-7 cursor-default items-center gap-1 rounded border-l-2 pr-1 outline-none focus-visible:ring-1 focus-visible:ring-[#9aa8ff] pointer-coarse:min-h-9 ${
          isSel ? "border-transparent bg-[#4659BD]/35" : partial ? "border-[#7f8cff]/60" : "border-transparent"
        } ${hov && !isSel ? "bg-white/10" : hov ? "bg-[#4659BD]/50" : ""}`;
        const spacer = <span className="w-4 shrink-0" />;

        if (r.kind === "asm") {
          return (
            <div key={r.key}>
              <div {...common} className={rowCls} style={{ paddingLeft: indent }} data-testid="asm-row" data-asm={r.id} data-look={lk ?? "mixed"}>
                <Caret open={r.open} onClick={() => onToggleOpen(r.key)} />
                {renaming === r.id ? (
                  <input
                    autoFocus
                    defaultValue={r.name}
                    maxLength={60}
                    aria-label="Assembly name"
                    data-testid="asm-rename"
                    onClick={(e) => e.stopPropagation()}
                    onFocus={(e) => e.currentTarget.select()}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Enter") onRename(r.id, e.currentTarget.value);
                      if (e.key === "Escape") onRenaming(null);
                    }}
                    onBlur={(e) => onRename(r.id, e.currentTarget.value)}
                    className="min-w-0 flex-1 rounded border border-white/30 bg-[#1d2030] px-1 py-0.5 text-sm text-white focus:outline-none"
                  />
                ) : (
                  <button
                    type="button"
                    tabIndex={-1}
                    className={`min-w-0 flex-1 truncate py-0.5 text-left font-medium text-white ${lk === "hidden" ? "opacity-45" : ""}`}
                    title={`${r.name} (${r.uids.length} parts). Double-click to rename.`}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      onRenaming(r.id);
                    }}
                    data-testid="asm-row-select"
                  >
                    {r.name}
                  </button>
                )}
                <span className="shrink-0 text-xs tabular-nums text-white/45">{r.uids.length}</span>
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label={`More for ${r.name}`}
                  aria-expanded={menuKey === r.key}
                  title="Rename, ungroup or delete"
                  onClick={(e) => {
                    e.stopPropagation();
                    setMenuKey((k) => (k === r.key ? null : r.key));
                  }}
                  className="flex h-5 w-4 shrink-0 items-center justify-center rounded text-white/50 hover:bg-white/10 hover:text-white"
                  data-testid="asm-menu"
                >
                  <svg aria-hidden viewBox="0 0 4 14" className="h-3 w-1" fill="currentColor">
                    <circle cx="2" cy="2" r="1.4" />
                    <circle cx="2" cy="7" r="1.4" />
                    <circle cx="2" cy="12" r="1.4" />
                  </svg>
                </button>
                <span className="shrink-0" onClick={(e) => e.stopPropagation()}>
                  <LookSwitch value={lk} onChange={(v) => onLook(uids, v)} compact testid="asm-look" />
                </span>
              </div>
              {menuKey === r.key && (
                <div className="mb-1 flex flex-wrap gap-1 py-1 text-xs" style={{ paddingLeft: indent + 20 }} data-testid="asm-menu-items">
                  {(
                    [
                      ["rename", "Rename"],
                      ["dissolve", "Ungroup"],
                      ["delete", "Delete"],
                    ] as const
                  ).map(([a, label]) => (
                    <button
                      key={a}
                      type="button"
                      className={`rounded border px-2 py-0.5 ${a === "delete" ? "border-red-400/50 text-red-200 hover:border-red-300" : "border-white/15 text-white/75 hover:border-white/40 hover:text-white"}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setMenuKey(null);
                        if (a === "rename") onRenaming(r.id);
                        else onMenu(r, a);
                      }}
                      data-testid={`asm-menu-${a}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        }

        const name = parts[r.partId]?.name ?? r.partId;
        const instance = r.kind === "part" && r.instance > 0;
        return (
          <div key={r.key} {...common} className={rowCls} style={{ paddingLeft: indent }} data-testid="parts-row" data-look={lk ?? "mixed"}>
            {r.kind === "parts" ? <Caret open={r.open} onClick={() => onToggleOpen(r.key)} /> : spacer}
            <span className={`flex min-w-0 flex-1 items-baseline gap-1 py-0.5 leading-tight ${lk === "hidden" ? "opacity-45" : ""}`}>
              <Link href={`/parts/${r.partId}`} title={name} onClick={(e) => e.stopPropagation()} className="shrink-0 font-mono text-xs text-[#9aa8ff] hover:underline">
                {r.partId}
              </Link>
              {r.custom !== undefined && <span className="shrink-0 text-xs text-white/70">{r.custom} mm</span>}
              {instance ? (
                <button type="button" tabIndex={-1} className="min-w-0 truncate text-left text-xs text-white/55" data-testid="parts-row-select">
                  &lt;{r.instance}&gt;
                </button>
              ) : (
                <button type="button" tabIndex={-1} title={`${name}: select in the build`} className="min-w-0 truncate text-left text-xs text-white/55 hover:text-white" data-testid="parts-row-select">
                  {name}
                </button>
              )}
            </span>
            {r.kind === "parts" && <span className="shrink-0 text-xs tabular-nums text-white">x{r.uids.length}</span>}
            <span className="shrink-0" onClick={(e) => e.stopPropagation()}>
              <LookSwitch value={lk} onChange={(v) => onLook(uids, v)} compact testid="row-look" />
            </span>
          </div>
        );
      })}
    </div>
  );
}
