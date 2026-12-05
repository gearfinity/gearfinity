// Custom-length 5:1 drive shafts.
//
// Each variant starts from the official part file and is lengthened or
// shortened inside a plain stretch of the shaft profile, so both ends (flange,
// snap tips, lock groove) stay exactly as designed. In every stretch band the
// only faces are the shaft's flat sides running along Z, so moving every vertex
// above the cut by the same amount keeps those faces on their planes: the cross
// section there is the official SHAFT_PROFILE at any length.
import type { Soup } from "./stl";

export type ShaftKind = "normal-flange" | "lockable-flange" | "normal-double" | "lockable-double";

export interface StretchOption {
  id: string;
  label: string;
  /** z bands (mm, in the template's own frame) that take the change, split evenly */
  bands: [number, number][];
}

export interface ShaftTemplate {
  kind: ShaftKind;
  baseId: string;
  title: string;
  blurb: string;
  url: string;
  /** official length, mm */
  length: number;
  options: StretchOption[];
}

export const SHAFT_TEMPLATES: ShaftTemplate[] = [
  {
    kind: "normal-flange",
    baseId: "DS5O",
    title: "Normal, flange on one end",
    blurb: "A flange on one end and a snap tip on the other, like the DS5O output shaft.",
    url: "/catalog/parts/DS5O_drive_shaft.stl",
    length: 24.75,
    options: [{ id: "body", label: "Along the shaft", bands: [[1.0, 18.75]] }],
  },
  {
    kind: "lockable-flange",
    baseId: "DS5OL",
    title: "Lockable, flange on one end",
    blurb: "The DS5OL design: a flange, a lock that grips the crank shaft, and a snap tip.",
    url: "/catalog/parts/DS5OL_drive_shaft.stl",
    length: 24.75,
    // The lock always stays beside the tip, where it meets the crank shaft, so
    // the length only ever changes between the flange and the lock.
    options: [{ id: "flange", label: "Between the flange and the lock", bands: [[1.0, 6.917]] }],
  },
  {
    kind: "normal-double",
    baseId: "DS5I",
    title: "Normal, tips on both ends",
    blurb: "Snap tips on both ends, like the DS5I input shaft.",
    url: "/catalog/parts/DS5I_drive_shaft.stl",
    length: 68.0,
    options: [{ id: "body", label: "Along the shaft", bands: [[24.5, 47.105]] }],
  },
  {
    kind: "lockable-double",
    baseId: "DS5IL",
    title: "Lockable, tips on both ends",
    blurb: "The DS5IL design: snap tips on both ends with the lock between them.",
    url: "/catalog/parts/DS5IL_drive_shaft.stl",
    length: 40.3,
    // The lock always stays beside one tip, where it meets the crank shaft, so the
    // length only changes between the lock and the other tip.
    options: [{ id: "body", label: "Between the lock and the other tip", bands: [[51.7, 57.149]] }],
  },
];

/** smallest change of the profile stretch we allow to remain, mm */
const KEEP = 0.8;
export const MAX_LENGTH = 250;

export function lengthLimits(t: ShaftTemplate, opt: StretchOption): [number, number] {
  // each band can shrink to KEEP mm; the change is split evenly across bands
  const shrink = Math.min(...opt.bands.map(([a, b]) => b - a - KEEP)) * opt.bands.length;
  return [Math.ceil((t.length - shrink) * 10) / 10, MAX_LENGTH];
}

export function zRange(p: Float32Array): [number, number] {
  let lo = Infinity, hi = -Infinity;
  for (let i = 2; i < p.length; i += 3) {
    if (p[i] < lo) lo = p[i];
    if (p[i] > hi) hi = p[i];
  }
  return [lo, hi];
}

/** A copy of the template, stretched to `length` and moved so it sits on z = 0. */
export function stretchShaft(template: Soup, t: ShaftTemplate, opt: StretchOption, length: number): Soup {
  const src = template.positions;
  const [lo, hi] = zRange(src);
  const delta = length - (hi - lo);
  const per = delta / opt.bands.length;
  const cuts = opt.bands.map(([a, b]) => (a + b) / 2).sort((x, y) => x - y);
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 3) {
    const z = src[i + 2];
    let shift = 0;
    for (const c of cuts) if (z > c) shift += per;
    out[i] = src[i];
    out[i + 1] = src[i + 1];
    out[i + 2] = z + shift - lo;
  }
  return { positions: out };
}

export function shaftFileName(t: ShaftTemplate, opt: StretchOption, length: number): string {
  const l = String(Math.round(length * 100) / 100);
  const where = t.options.length > 1 ? `_${opt.id}` : "";
  return `${t.baseId}-custom_${l}mm${where}.stl`;
}
