// Typed access to the Gearfinity configuration model (modules.config.json,
// synced from the repo root by scripts/sync-data.mjs).
import rawConfig from "@/data/modules.config.json";
import { PREVIEW_MODULES, PREVIEW_PART_COLORS } from "./preview-modules";

export interface Slot {
  recommended: string;
  qty?: number | string;
  alternatives?: string[];
  role?: string;
  note?: string;
  alt_note?: string;
  fits_available?: Record<string, string[]>;
  /** several colours for one slot, e.g. 1 grey (slow end) + 1 blue (fast end);
   *  role = which scene instances (kin.role) get that colour in 3D */
  color_split?: { color: string; qty: number; note?: string; role?: string }[];
}

export interface Variant {
  stages: string[];
  slot_overrides?: Record<string, string>;
  cover: string | null;
  cover_qty?: number;
  /** slots only this variant has, or its own version of a shared slot
   *  (a different quantity or colour split) */
  slots?: Record<string, Slot>;
}

export interface ModuleDef {
  name: string;
  assembly_video?: string;
  uses_submodule?: string;
  shared_slots?: Record<string, Slot>;
  variants: Record<string, Variant>;
}

export interface GfConfig {
  defaults: { core_fit: string };
  core_style_codes: Record<string, string>;
  core_fit_codes: Record<string, string>;
  colors?: Record<string, string>;
  render_colors?: Record<string, string>;
  part_colors?: Record<string, string>;
  submodules: {
    planetary_stage: {
      name: string;
      description: string;
      assembly_video?: string;
      slots: Record<string, Slot>;
    };
  };
  modules: Record<string, ModuleDef>;
}

const base = rawConfig as unknown as GfConfig;

/** modules open for review at /build/<id> but not listed anywhere (lib/preview-modules.ts) */
export const PREVIEW_MODULE_IDS = Object.keys(PREVIEW_MODULES).filter((id) => !base.modules[id]);
export function isPreviewModule(id: string): boolean {
  return PREVIEW_MODULE_IDS.includes(id);
}

// a module already in modules.config.json always wins over a preview of the same id
export const config: GfConfig = {
  ...base,
  part_colors: { ...PREVIEW_PART_COLORS, ...(base.part_colors ?? {}) },
  modules: { ...PREVIEW_MODULES, ...base.modules },
};

/** every module with a /build page, published first */
export const MODULE_IDS = [...Object.keys(base.modules), ...PREVIEW_MODULE_IDS];

export function moduleDef(id: string): ModuleDef | undefined {
  return config.modules[id];
}

/** Core part ID for a stage style + fit (e.g. middle/tight -> PGC5MT). */
export function corePid(style: string, fit: string): string {
  return config.submodules.planetary_stage.slots.core.recommended
    .replace("{style}", config.core_style_codes[style] ?? "?")
    .replace("{fit}", config.core_fit_codes[fit] ?? "");
}

/** Default core fit for a stage style: the first listed (tight, since 28 Nov 2026). */
export function defaultFit(style: string): string {
  return fitsFor(style)[0] ?? "standard";
}

export function fitsFor(style: string): string[] {
  const fits =
    config.submodules.planetary_stage.slots.core.fits_available ?? {};
  return fits[style] ?? ["standard"];
}

/** Flattened parts rows for a module variant (stage slots + cover + shared). */
export function slotRows(moduleId: string, variantName: string) {
  const mod = moduleDef(moduleId);
  const v = mod?.variants[variantName];
  if (!mod || !v) return [];
  const rows: { name: string; slot: Slot; qty: number | string }[] = [];
  const stageSlots = config.submodules.planetary_stage.slots;
  for (const [name, slot] of Object.entries(stageSlots)) {
    if (name === "core") continue;
    const per = typeof slot.qty === "number" ? slot.qty : 1;
    rows.push({ name, slot, qty: v.stages.length * per });
  }
  if (v.cover) rows.push({ name: "gearbox cover", slot: { recommended: v.cover }, qty: v.cover_qty ?? 1 });
  const overrides = v.slot_overrides ?? {}; // per-variant part, e.g. handle_plate HP1/HP3
  for (const [name, base] of Object.entries(mod.shared_slots ?? {})) {
    const slot = overrides[name] ? { ...base, recommended: overrides[name] } : base;
    rows.push({ name, slot, qty: slot.qty ?? 1 });
  }
  // the variant's own slots: replace a shared slot of the same name in place, else add
  for (const [name, slot] of Object.entries(v.slots ?? {})) {
    const row = { name, slot, qty: slot.qty ?? 1 };
    const at = rows.findIndex((r) => r.name === name);
    if (at >= 0) rows[at] = row;
    else rows.push(row);
  }
  return rows;
}

/** Recommended print colour name for a part (e.g. "blue"), if known. */
export function partColor(pid: string): string | undefined {
  const c = config.part_colors;
  if (!c) return undefined;
  if (c[pid]) return c[pid];
  // a core's fit code (PGC5OT = PGC5O, tight fit) prints in the same colour as its style
  const core = pid.match(/^(PGC5[A-Z])T$/);
  return core ? c[core[1]] : undefined;
}

/** CSS colour for a colour name from the config ("blue" -> "#4b60ca"). */
export function colorHex(name: string): string {
  return config.colors?.[name] ?? name;
}

/** 3D material colour for a colour name: the viewer lighting darkens
 *  materials, so some colours carry a lighter render value. */
export function renderHex(name: string): string {
  return config.render_colors?.[name] ?? colorHex(name);
}
