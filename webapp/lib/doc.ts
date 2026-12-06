// One file format for everything the build tool keeps: library assemblies, builds saved
// in the browser, exported files and share links (and, later, builds saved to an
// account and shared with others). Pure and free of `three` (and of non-erasable
// TypeScript) so Node can test it directly. Connectors are never stored: they are read
// again from the catalogue by part id when a document is loaded.
import { reconcile, toTemplate, type BuildTree, type TplNode } from "./tree.ts";

export type { TplNode } from "./tree.ts";

export const DOC_VERSION = 1;
export const MAX_PARTS = 600;
export const MAX_NAME = 80;

export interface DocPart {
  /** id within this document (1..n) */
  u: number;
  /** catalogue part id, e.g. "PGC5MT" */
  p: string;
  /** 12 numbers: rows 0..2 of the row-major 4x4 (bottom row is 0 0 0 1). Rotation 6 dp, translation 4 dp, mm. */
  m: number[];
  /** fit set: parts placed together that are known to fit (today's `group`); omitted = none */
  g?: number;
  /** custom shaft: baseId, optionId, length */
  c?: { b: string; o: string; l: number };
  /** modified after placing (swapped or resized) */
  x?: 1;
  /** spin: key, origin, dir, in the part frame */
  s?: { k: string; o: number[]; d: number[] };
  /** look; omitted = solid */
  k?: "ghost" | "hidden";
}

export interface BuildDoc {
  /** assembly = meant to be dropped into other builds */
  gf: "build" | "assembly";
  v: 1;
  /** at most 80 characters */
  name: string;
  /** library entries only */
  blurb?: string;
  /** connectors.json version it was made against */
  catalog?: string;
  parts: DocPart[];
  /** every u appears exactly once */
  tree: TplNode[];
  /** running the build (optional, no version bump: older clients ignore it): the input part u,
   *  its body id (a printed core's "sun"), and the unit direction it turns (3 dp). Written only
   *  once the user has picked an input or reversed, and by the library for its modules. */
  run?: DocRun;
}

export interface DocRun {
  i: number;
  b?: string;
  w?: number[];
}

/** A placed part as the build tool holds it, without `three`: `matrix` is the 16
 *  column-major numbers of a THREE.Matrix4 (part frame -> build frame). */
export interface PlainPart {
  uid: number;
  partId: string;
  matrix: ArrayLike<number>;
  group?: number | null;
  custom?: { baseId: string; optionId: string; length: number };
  modified?: boolean;
  spin?: { key: string; origin: number[]; dir: number[] };
}

export class DocError extends Error {}

const r6 = (n: number) => Math.round(n * 1e6) / 1e6 || 0;
const r4 = (n: number) => Math.round(n * 1e4) / 1e4 || 0;

/** The 12 stored numbers from a column-major 4x4. */
export function rowsOf(e: ArrayLike<number>): number[] {
  return [r6(e[0]), r6(e[4]), r6(e[8]), r4(e[12]), r6(e[1]), r6(e[5]), r6(e[9]), r4(e[13]), r6(e[2]), r6(e[6]), r6(e[10]), r4(e[14])];
}

/** The 16 row-major numbers (for matrixFromRowMajor) from the 12 stored ones. */
export function rowMajor(m: number[]): number[] {
  return [...m.slice(0, 12), 0, 0, 0, 1];
}

/** The current build (or the parts of one assembly, see `asmId`) as a document. Parts
 *  are numbered in tree order. With `rebase`, matrices are moved so the first part's
 *  frame is the origin (what an assembly saved for reuse wants). */
export function serialize(
  placed: PlainPart[],
  tree: BuildTree,
  look: Record<number, string>,
  meta: {
    name: string;
    gf?: "build" | "assembly";
    catalog?: string;
    asmId?: string | null;
    rebase?: ArrayLike<number>;
    /** the run input the user picked (by uid) and/or the direction it turns; omitted = no hint */
    run?: { uid: number; body?: string; w?: number[] } | null;
  },
): BuildDoc {
  const byUid = new Map(placed.map((p) => [p.uid, p]));
  const t = reconcile(tree, placed.map((p) => p.uid));
  const { tpl, order } = toTemplate(t, meta.asmId ?? null);
  const groups = new Map<number, number>();
  const inv = meta.rebase ? invertRigid(meta.rebase) : null;
  const parts: DocPart[] = order.map((uid, i) => {
    const p = byUid.get(uid)!;
    const e = inv ? multiply(inv, p.matrix) : p.matrix;
    const d: DocPart = { u: i + 1, p: p.partId, m: rowsOf(e) };
    if (p.group !== null && p.group !== undefined) {
      if (!groups.has(p.group)) groups.set(p.group, groups.size + 1);
      d.g = groups.get(p.group);
    }
    if (p.custom) d.c = { b: p.custom.baseId, o: p.custom.optionId, l: p.custom.length };
    if (p.modified) d.x = 1;
    if (p.spin) d.s = { k: p.spin.key, o: p.spin.origin.map(r4), d: p.spin.dir.map(r6) };
    const lk = look[uid];
    if (lk === "ghost" || lk === "hidden") d.k = lk;
    return d;
  });
  const doc: BuildDoc = { gf: meta.gf ?? "build", v: DOC_VERSION, name: cleanName(meta.name) || "Untitled build", parts, tree: tpl };
  if (meta.catalog) doc.catalog = meta.catalog;
  if (meta.run) {
    const i = order.indexOf(meta.run.uid);
    if (i >= 0) {
      const run: DocRun = { i: i + 1 };
      if (meta.run.body) run.b = meta.run.body;
      if (meta.run.w && meta.run.w.length === 3 && meta.run.w.every(Number.isFinite)) {
        let w = meta.run.w;
        if (inv) w = [0, 1, 2].map((r) => inv[r] * w[0] + inv[4 + r] * w[1] + inv[8 + r] * w[2]);
        const n = Math.hypot(w[0], w[1], w[2]);
        if (n > 0) run.w = w.map((x) => Math.round((x / n) * 1000) / 1000 || 0);
      }
      doc.run = run;
    }
  }
  return doc;
}

/** Column-major 4x4 product a * b. */
function multiply(a: ArrayLike<number>, b: ArrayLike<number>): number[] {
  const out = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    out[c * 4 + r] = s;
  }
  return out;
}

/** Inverse of a rotation + translation (column-major). */
function invertRigid(m: ArrayLike<number>): number[] {
  // transpose the 3x3, then -R^T t
  const R = [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]]; // columns
  const t = [m[12], m[13], m[14]];
  const out = [R[0], R[3], R[6], 0, R[1], R[4], R[7], 0, R[2], R[5], R[8], 0, 0, 0, 0, 1];
  for (let r = 0; r < 3; r++) out[12 + r] = -(out[r] * t[0] + out[4 + r] * t[1] + out[8 + r] * t[2]);
  return out;
}

export function cleanName(name: string): string {
  return String(name).replace(/[\u0000-\u001f\u007f]/g, " ").trim().replace(/\s+/g, " ").slice(0, MAX_NAME);
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const nums = (x: unknown, n: number) => Array.isArray(x) && x.length === n && x.every(finite);

/** Bring an older document up to DOC_VERSION. Refuses documents from a newer build tool. */
export function migrate(doc: unknown): BuildDoc {
  if (!isObj(doc)) throw new DocError("This is not a Gearfinity build file.");
  const v = doc.v;
  if (!finite(v) || v < 1) throw new DocError("This file has no build tool version, so it cannot be read.");
  if (v > DOC_VERSION) throw new DocError("This build was made by a newer version of the build tool. Reload the page to get the latest version.");
  const out = { ...doc } as unknown as BuildDoc;
  // v1 is the first version; a file with no tree is read through its fit sets
  if (!Array.isArray(out.tree) && Array.isArray(out.parts)) out.tree = treeFromGroups(out.parts as DocPart[]);
  return out;
}

/** Checks shape, version and limits. Throws DocError with a plain message. */
export function parseDoc(input: unknown): BuildDoc {
  const doc = migrate(typeof input === "string" ? parseJson(input) : input);
  if (doc.gf !== "build" && doc.gf !== "assembly") throw new DocError("This is not a Gearfinity build file.");
  if (typeof doc.name !== "string") throw new DocError("The build has no name.");
  if (doc.name.length > MAX_NAME) throw new DocError(`The build's name is longer than ${MAX_NAME} characters.`);
  if (doc.blurb !== undefined && typeof doc.blurb !== "string") throw new DocError("The build's description is not text.");
  if (doc.catalog !== undefined && typeof doc.catalog !== "string") throw new DocError("The build's catalogue stamp is not text.");
  if (!Array.isArray(doc.parts)) throw new DocError("The build has no parts list.");
  if (doc.parts.length > MAX_PARTS) throw new DocError(`The build has ${doc.parts.length} parts; at most ${MAX_PARTS} can be loaded.`);
  const us = new Set<number>();
  doc.parts.forEach((p: unknown, i: number) => {
    const at = `Part ${i + 1}`;
    if (!isObj(p)) throw new DocError(`${at} is not a part.`);
    if (!Number.isInteger(p.u) || (p.u as number) < 1) throw new DocError(`${at} has no number.`);
    if (us.has(p.u as number)) throw new DocError(`${at} has the same number as another part.`);
    us.add(p.u as number);
    if (typeof p.p !== "string" || !/^[A-Za-z0-9._-]{1,40}$/.test(p.p)) throw new DocError(`${at} has no part id.`);
    if (!nums(p.m, 12)) throw new DocError(`${at} (${p.p}) has no valid position.`);
    if (p.g !== undefined && !(Number.isInteger(p.g) && (p.g as number) > 0)) throw new DocError(`${at} (${p.p}) has a bad fit set.`);
    if (p.x !== undefined && p.x !== 1) throw new DocError(`${at} (${p.p}) has a bad modified flag.`);
    if (p.k !== undefined && p.k !== "ghost" && p.k !== "hidden") throw new DocError(`${at} (${p.p}) has an unknown look.`);
    if (p.c !== undefined) {
      const c = p.c;
      if (!isObj(c) || typeof c.b !== "string" || typeof c.o !== "string" || !finite(c.l) || c.l <= 0 || c.l > 2000) throw new DocError(`${at} (${p.p}) has a bad custom length.`);
    }
    if (p.s !== undefined) {
      const s = p.s;
      if (!isObj(s) || typeof s.k !== "string" || !nums(s.o, 3) || !nums(s.d, 3)) throw new DocError(`${at} (${p.p}) has a bad turning axis.`);
    }
  });
  if (!Array.isArray(doc.tree)) throw new DocError("The build has no assembly tree.");
  const met = new Set<number>();
  const check = (nodes: unknown[], depth: number) => {
    if (depth > 24) throw new DocError("The assembly tree is nested too deeply.");
    for (const n of nodes) {
      if (typeof n === "number") {
        if (!us.has(n)) throw new DocError(`The assembly tree names part ${n}, which the build does not have.`);
        if (met.has(n)) throw new DocError(`Part ${n} appears twice in the assembly tree.`);
        met.add(n);
      } else if (isObj(n) && typeof n.n === "string" && Array.isArray(n.c) && (n.src === undefined || typeof n.src === "string")) {
        if (n.n.length > 60) throw new DocError("An assembly name is longer than 60 characters.");
        check(n.c, depth + 1);
      } else throw new DocError("The assembly tree has an entry that is neither a part nor an assembly.");
    }
  };
  check(doc.tree, 0);
  if (met.size !== us.size) throw new DocError(`${us.size - met.size} parts are missing from the assembly tree.`);
  if (doc.run !== undefined) {
    const r: unknown = doc.run;
    if (!isObj(r) || !Number.isInteger(r.i) || !us.has(r.i as number)) throw new DocError("The build's run setting names a part the build does not have.");
    if (r.b !== undefined && (typeof r.b !== "string" || r.b.length > 12 || !/^[A-Za-z0-9_-]+$/.test(r.b))) throw new DocError("The build's run setting has a bad body name.");
    if (r.w !== undefined && !nums(r.w, 3)) throw new DocError("The build's run setting has a bad direction.");
  }
  return doc;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new DocError("This file is not a Gearfinity build file (it is not JSON).");
  }
}

/** A tree for a document that has none: one assembly per fit set, the rest at the top. */
export function treeFromGroups(parts: DocPart[]): TplNode[] {
  const out: TplNode[] = [];
  const byG = new Map<number, { n: string; c: TplNode[] }>();
  for (const p of parts) {
    if (p.g === undefined) {
      out.push(p.u);
      continue;
    }
    let a = byG.get(p.g);
    if (!a) {
      a = { n: `Group ${byG.size + 1}`, c: [] };
      byG.set(p.g, a);
      out.push(a);
    }
    a.c.push(p.u);
  }
  return out;
}
