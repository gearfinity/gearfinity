// Running a build: which bodies turn, about what, and how fast, relative to one input.
//
// Nodes are the bodies of the placed parts (data/mech.json, lib/mech.ts), keyed `${uid}:${body}`.
//
// 1. Locks join bodies into rigid groups: every connector mate (lib/build3d findMates), every
//    shaft running through a socket, and every journal sitting in a seat (axes within 2 deg,
//    radial offset under 0.6 mm, axial overlap at least 2 mm).
// 2. Every group holding a frame body (or a body in opts.hold) is ground; all of them are one.
// 3. Every other group with an axis line (its shaft connectors, the stage axis of a sun or cage
//    it holds) is a rotor: one revolute joint to ground when the lines are collinear (0.6 mm,
//    2 deg); a group whose lines are not collinear cannot turn ("jammed"). Groups with no axis
//    stay still and are not reported. Planets are child joints on their cage's group.
// 4. Unknowns: one rate per rotor and per planet. One equation per gear mesh: both bodies move
//    at the same speed along the tangent at the pitch point. Coefficients divided by module/2
//    are integers (tooth counts); one that is not within 0.05 of an integer means the gears are
//    not truly in mesh, and the equation is dropped with a `near` note. Solved exactly over
//    BigInt rationals (lib/rational.ts).
//    Gears of different parts (bevel gears, mech.json `gears`) mesh when their pitch-cone apexes
//    meet (0.6 mm; a near note up to 2 mm), the angle between their axes is the sum of their cone
//    angles (2 deg) and their modules agree (5%). Their pitch point is on both outer pitch circles,
//    the tangent across both axes; the equation is the same as for the gears of one part.
//
// Imports use explicit extensions (as lib/doc.ts does) so Node can test this file directly.
import * as THREE from "three";
import { connKey, findMates, type ConnectorType, type Placed } from "./build3d.ts";
import { defaultMech, type MechPart } from "./mech.ts";
import * as R from "./rational.ts";
import type { Q } from "./rational.ts";

export interface RunOpts {
  /** drive from this part (and body; default its main body) */
  input?: { uid: number; body?: string };
  /** the document's run hint, with its part number already turned into a uid */
  run?: { uid: number; body?: string; w?: number[] };
  /** unit vector of the input's angular velocity (build frame) */
  w?: number[];
  /** body keys welded to ground */
  hold?: string[];
}

export interface RunStep {
  origin: number[];
  dir: number[];
  /** turns per turn of the input, about `dir` */
  rate: number;
  /** the same, exact */
  q: { n: string; d: string };
}

export interface RunMotion {
  key: string;
  uid: number;
  body: string;
  /** ground to body: M(theta) = R(step1, rate1 theta) * R(step2, rate2 theta) * M0 */
  steps: RunStep[];
}

export type RunNoteKind = "undriven" | "free" | "near" | "jammed";

export interface RunNote {
  kind: RunNoteKind;
  uids: number[];
  message: string;
  /** near: what came close (journal, axis, mesh) and the measured gap, mm */
  what?: "journal" | "axis" | "mesh";
  gapMm?: number;
}

export interface RunPlan {
  ok: boolean;
  reason?: "nothing" | "locked";
  message?: string;
  /** locked: the parts that make it so */
  conflict?: number[];
  input?: { uid: number; body: string; key: string };
  /** the outermost part turning with the input (a crank handle, a fan, a bare shaft end): the
   *  chain's input end as a person would point at it; the same rotor as `input` */
  inputEnd?: { uid: number; body: string; key: string };
  /** unit angular velocity of the input */
  w?: number[];
  motions: RunMotion[];
  /** every body's total rate, exact ("0" for still bodies): turns per input turn, signed against
   *  the input's direction (about the body's own axis where that is not parallel to the input's) */
  rates: Record<string, { n: string; d: string }>;
  /** the rotor farthest from the input, as turns per input turn (absolute); uid/body/key are its
   *  outermost part (see inputEnd). `end`: that part is an outer end a person can see turn (a crank,
   *  a fan, a free shaft end); false when the far rotor is only a gear inside a stage (a sun with
   *  nothing fitted to it), which is no output */
  ratio?: { key: string; uid: number; body: string; n: string; d: string; value: number; end: boolean };
  notes: RunNote[];
}

// ---- tolerances (design section 2.2 / 2.3) ----
const AXIS_ANGLE = (2 * Math.PI) / 180;
const LINE_GAP = 0.6;
const LINE_NEAR = 2.0;
const JOURNAL_GAP = 0.6;
const JOURNAL_NEAR = 3.0;
const JOURNAL_OVERLAP = 2.0;
const SNAP = 0.05;

interface Line {
  o: THREE.Vector3;
  d: THREE.Vector3;
  /** a stage axis (exact) rather than a shaft connector */
  stage: boolean;
  uid: number;
}

interface BodyNode {
  key: string;
  uid: number;
  partId: string;
  id: string;
  role: string;
  frame: boolean;
  virtual: boolean;
  /** its own joint to the ring (sun, cage) or the cage (planet), world */
  joint?: Line;
}

interface Step {
  u: number;
  /** the line used for the mesh coefficient (the body's own joint where it has one) */
  o: THREE.Vector3;
  d: THREE.Vector3;
}

const v3 = (a: number[]) => new THREE.Vector3(a[0], a[1], a[2]);
const arr = (v: THREE.Vector3) => [v.x, v.y, v.z].map((x) => Math.round(x * 1e6) / 1e6 || 0);

function lineGap(a: Line, b: Line): { angle: number; gap: number } {
  const angle = Math.acos(Math.min(1, Math.abs(a.d.dot(b.d))));
  const v = b.o.clone().sub(a.o);
  const gap = v.clone().addScaledVector(a.d, -v.dot(a.d)).length();
  return { angle, gap };
}

class UF {
  p = new Map<string, string>();
  find(x: string): string {
    let r = this.p.get(x) ?? x;
    if (r === x) return x;
    r = this.find(r);
    this.p.set(x, r);
    return r;
  }
  union(a: string, b: string) {
    const x = this.find(a), y = this.find(b);
    if (x !== y) this.p.set(x, y);
  }
}

/** The run plan of a build. Pure: reads the placed parts, never changes them. */
export function planRun(
  placed: Placed[],
  mech: Record<string, MechPart> | undefined,
  types: Record<string, ConnectorType>,
  opts: RunOpts = {},
): RunPlan {
  const nodes = new Map<string, BodyNode>();
  const partMech = new Map<number, MechPart>();
  const byUid = new Map(placed.map((p) => [p.uid, p]));
  const notes: RunNote[] = [];
  const label = (uid: number) => byUid.get(uid)?.partId ?? `part ${uid}`;
  const mainOf = (uid: number) => {
    const mp = partMech.get(uid)!;
    return mp.bodies.find((b) => b.role === "main")?.id ?? mp.bodies[0].id;
  };
  const bodyOf = (uid: number, connId: string) => {
    const mp = partMech.get(uid);
    return `${uid}:${mp?.conn[connId] ?? mainOf(uid)}`;
  };

  for (const p of placed) {
    const mp = mech?.[p.partId] ?? defaultMech(p.connectors);
    partMech.set(p.uid, mp);
    const nm = new THREE.Matrix3().setFromMatrix4(p.matrix);
    for (const b of mp.bodies) {
      const j = mp.joints.find((x) => x.body === b.id);
      nodes.set(`${p.uid}:${b.id}`, {
        key: `${p.uid}:${b.id}`,
        uid: p.uid,
        partId: p.partId,
        id: b.id,
        role: b.role,
        frame: b.frame,
        virtual: !!b.virtual,
        joint: j ? { o: v3(j.origin).applyMatrix4(p.matrix), d: v3(j.dir).applyMatrix3(nm).normalize(), stage: true, uid: p.uid } : undefined,
      });
    }
  }

  // ---- 1. locks ----
  const uf = new UF();
  const adj = new Map<string, string[]>();
  const lock = (a: string, b: string) => {
    if (a === b) return;
    uf.union(a, b);
    (adj.get(a) ?? adj.set(a, []).get(a)!).push(b);
    (adj.get(b) ?? adj.set(b, []).get(b)!).push(a);
  };
  const { pairs, through, used } = findMates(placed, types);
  // a part with a free 5:1 shaft end sticking out: the outer end of its rotor
  const openShaftEnd = new Set(
    placed.filter((p) => p.connectors.some((c) => c.type === "shaft5" && c.gender === "male" && !used.has(connKey(p.uid, c.id)))).map((p) => p.uid),
  );
  const outerEnd = (r: { bodies: BodyNode[] }) =>
    r.bodies.find((b) => !b.virtual && b.role === "main" && partMech.get(b.uid)?.input === "crank") ??
    r.bodies.find((b) => !b.virtual && partMech.get(b.uid)?.output === "fan") ??
    r.bodies.find((b) => !b.virtual && b.role === "main" && openShaftEnd.has(b.uid));
  const outermost = (r: { bodies: BodyNode[] }) => outerEnd(r) ?? representative(r, partMech);
  for (const m of pairs) lock(bodyOf(m.a.owner, m.a.def.id), bodyOf(m.b.owner, m.b.def.id));
  for (const t of through) lock(bodyOf(t.shaft.owner, t.shaft.def.id), bodyOf(t.socket.owner, t.socket.def.id));

  interface WSeat { uid: number; key: string; o: THREE.Vector3; d: THREE.Vector3; half: number }
  interface WJournal { uid: number; key: string; o: THREE.Vector3; d: THREE.Vector3; half: number }
  const seats: WSeat[] = [];
  const journals: WJournal[] = [];
  for (const p of placed) {
    const mp = partMech.get(p.uid)!;
    const nm = new THREE.Matrix3().setFromMatrix4(p.matrix);
    for (const s of mp.seats) seats.push({ uid: p.uid, key: `${p.uid}:${s.body}`, o: v3(s.origin).applyMatrix4(p.matrix), d: v3(s.dir).applyMatrix3(nm).normalize(), half: s.half });
    for (const j of mp.journals) journals.push({ uid: p.uid, key: `${p.uid}:${mainOf(p.uid)}`, o: v3(j.origin).applyMatrix4(p.matrix), d: v3(j.dir).applyMatrix3(nm).normalize(), half: j.half });
  }
  const nearJournals: { j: WJournal; s: WSeat; gap: number }[] = [];
  for (const j of journals) {
    for (const s of seats) {
      if (s.uid === j.uid) continue;
      if (Math.abs(j.d.dot(s.d)) < Math.cos(AXIS_ANGLE)) continue;
      const v = j.o.clone().sub(s.o);
      const t = v.dot(s.d);
      const radial = v.clone().addScaledVector(s.d, -t).length();
      const overlap = Math.min(t + j.half, s.half) - Math.max(t - j.half, -s.half);
      if (overlap < JOURNAL_OVERLAP) continue;
      if (radial < JOURNAL_GAP) lock(j.key, s.key);
      else if (radial <= JOURNAL_NEAR) nearJournals.push({ j, s, gap: radial });
    }
  }

  // ---- 2. ground ----
  const held = new Set(opts.hold ?? []);
  const groundRoots = new Set<string>();
  for (const n of nodes.values()) if (n.frame || held.has(n.key)) groundRoots.add(uf.find(n.key));
  const isGround = (key: string) => groundRoots.has(uf.find(key));

  for (const { j, s, gap } of nearJournals) {
    if (uf.find(j.key) === uf.find(s.key)) continue;
    if (notes.some((x) => x.what === "journal" && x.uids[0] === j.uid && x.uids[1] === s.uid)) continue;
    notes.push({ kind: "near", what: "journal", gapMm: round3(gap), uids: [j.uid, s.uid],
      message: `${label(j.uid)} sits ${round3(gap)} mm off the bore of ${label(s.uid)}, so it is not held by it.` });
  }

  // ---- 3. rotors ----
  const members = new Map<string, BodyNode[]>();
  for (const n of nodes.values()) {
    if (n.role === "planet") continue; // child joints on their cage
    const r = uf.find(n.key);
    (members.get(r) ?? members.set(r, []).get(r)!).push(n);
  }
  interface Rotor { root: string; u: number; line: Line; bodies: BodyNode[] }
  const rotors: Rotor[] = [];
  const rotorOf = new Map<string, Rotor>();
  const jammed = new Map<string, number[]>();
  for (const [root, bodies] of members) {
    if (groundRoots.has(root)) continue;
    const lines: Line[] = [];
    for (const b of bodies) {
      if ((b.role === "sun" || b.role === "cage") && b.joint) lines.push(b.joint);
    }
    for (const b of bodies) {
      const p = byUid.get(b.uid)!;
      const nm = new THREE.Matrix3().setFromMatrix4(p.matrix);
      for (const c of p.connectors) {
        if (c.type !== "shaft5" || bodyOf(b.uid, c.id) !== b.key) continue;
        lines.push({ o: v3(c.pos).applyMatrix4(p.matrix), d: v3(c.axis).applyMatrix3(nm).normalize(), stage: false, uid: b.uid });
      }
    }
    if (!lines.length) continue; // loose: stays still, not reported
    const ref = lines.find((l) => l.stage) ?? lines[0];
    let bad: Line | null = null;
    let near: number | null = null;
    for (const l of lines) {
      const { angle, gap } = lineGap(ref, l);
      if (angle <= AXIS_ANGLE && gap <= LINE_GAP) continue;
      bad = l;
      if (angle <= AXIS_ANGLE && gap <= LINE_NEAR) near = gap;
      break;
    }
    if (bad) {
      const pair = [ref.uid, bad.uid];
      jammed.set(root, pair);
      if (near !== null) {
        notes.push({ kind: "near", what: "axis", gapMm: round3(near), uids: pair,
          message: `The axes of ${label(pair[0])} and ${label(pair[1])} are ${round3(near)} mm apart, so they cannot turn together.` });
      }
      continue;
    }
    const rot: Rotor = { root, u: rotors.length, line: { ...ref, d: ref.d.clone().normalize() }, bodies };
    rotors.push(rot);
    rotorOf.set(root, rot);
  }

  // ---- 4. unknowns and chains ----
  let nU = rotors.length;
  const planetU = new Map<string, number>();
  for (const n of nodes.values()) if (n.role === "planet") planetU.set(n.key, nU++);
  const uOwner: { kind: "rotor" | "planet"; rotor?: Rotor; key?: string }[] = [
    ...rotors.map((r) => ({ kind: "rotor" as const, rotor: r })),
    ...[...planetU.keys()].map((k) => ({ kind: "planet" as const, key: k })),
  ];
  const cageKey = (uid: number) => {
    const mp = partMech.get(uid)!;
    const c = mp.bodies.find((b) => b.role === "cage");
    return c ? `${uid}:${c.id}` : null;
  };
  /** a planet's spin axis, in the sense of its cage's rotor when there is one */
  const planetDir = (n: BodyNode): THREE.Vector3 => {
    const ck = cageKey(n.uid);
    const rot = ck ? rotorOf.get(uf.find(ck)) : undefined;
    return rot && n.joint!.d.dot(rot.line.d) < 0 ? n.joint!.d.clone().negate() : n.joint!.d;
  };
  /** chain for mesh coefficients (own joint lines) */
  const chain = (key: string): Step[] => {
    const n = nodes.get(key)!;
    if (n.role === "planet") {
      const ck = cageKey(n.uid);
      const out: Step[] = ck ? chain(ck) : [];
      out.push({ u: planetU.get(key)!, o: n.joint!.o, d: planetDir(n) });
      return out;
    }
    const rot = rotorOf.get(uf.find(key));
    if (!rot) return [];
    const own = n.joint && (n.role === "sun" || n.role === "cage") ? n.joint : rot.line;
    // the coefficient must use the rotor's direction sense
    const d = own.d.dot(rot.line.d) < 0 ? own.d.clone().negate() : own.d;
    return [{ u: rot.u, o: own.o, d }];
  };

  // ---- 5. equations ----
  interface Eq { row: Map<number, number>; uids: number[]; keys: string[] }
  const eqs: Eq[] = [];
  for (const p of placed) {
    const mp = partMech.get(p.uid)!;
    if (!mp.meshes.length) continue;
    const nm = new THREE.Matrix3().setFromMatrix4(p.matrix);
    for (const g of mp.meshes) {
      const ka = `${p.uid}:${g.a}`, kb = `${p.uid}:${g.b}`;
      const c = v3(g.pitch).applyMatrix4(p.matrix);
      const t = v3(g.tangent).applyMatrix3(nm).normalize();
      const row = new Map<number, number>();
      let worst = 0;
      const addChain = (steps: Step[], sgn: number) => {
        for (const s of steps) {
          const x = s.d.clone().cross(c.clone().sub(s.o)).dot(t) / (g.m / 2);
          const k = Math.round(x);
          worst = Math.max(worst, Math.abs(x - k));
          row.set(s.u, (row.get(s.u) ?? 0) + sgn * k);
        }
      };
      addChain(chain(ka), 1);
      addChain(chain(kb), -1);
      if (worst > SNAP) {
        notes.push({ kind: "near", what: "mesh", gapMm: round3((worst * g.m) / 2), uids: [p.uid],
          message: `Two gears of ${label(p.uid)} are ${round3((worst * g.m) / 2)} mm out of true mesh, so they are not driven together.` });
        continue;
      }
      for (const [u, v] of [...row]) if (v === 0) row.delete(u);
      if (row.size) eqs.push({ row, uids: [p.uid], keys: [ka, kb] });
    }
  }

  // ---- 5b. gears of different parts (bevel pairs) ----
  interface WGear { uid: number; key: string; apex: THREE.Vector3; d: THREE.Vector3; z: number; m: number; cone: number }
  const wgears: WGear[] = [];
  for (const p of placed) {
    const mp = partMech.get(p.uid)!;
    if (!mp.gears?.length) continue;
    const nm = new THREE.Matrix3().setFromMatrix4(p.matrix);
    for (const g of mp.gears) {
      wgears.push({ uid: p.uid, key: `${p.uid}:${g.body}`, apex: v3(g.apex).applyMatrix4(p.matrix), d: v3(g.dir).applyMatrix3(nm).normalize(), z: g.z, m: g.m, cone: g.cone });
    }
  }
  for (let i = 0; i < wgears.length; i++) {
    for (let j = i + 1; j < wgears.length; j++) {
      const a = wgears[i], b = wgears[j];
      if (a.uid === b.uid) continue;
      if (Math.abs(a.m - b.m) > 0.05 * Math.max(a.m, b.m)) continue;
      const between = Math.acos(Math.max(-1, Math.min(1, a.d.dot(b.d))));
      if (between < AXIS_ANGLE || Math.abs(between - (a.cone + b.cone)) > AXIS_ANGLE) continue;
      const gap = a.apex.distanceTo(b.apex);
      if (gap > LINE_NEAR) continue;
      if (gap > LINE_GAP) {
        notes.push({ kind: "near", what: "mesh", gapMm: round3(gap), uids: [a.uid, b.uid],
          message: `The gears of ${label(a.uid)} and ${label(b.uid)} are ${round3(gap)} mm out of true mesh, so they are not driven together.` });
        continue;
      }
      const m = (a.m + b.m) / 2;
      const apex = a.apex.clone().add(b.apex).multiplyScalar(0.5);
      // outer pitch point: on a's pitch cone at a's cone angle from its axis, toward b's axis
      const across = b.d.clone().addScaledVector(a.d, -b.d.dot(a.d)).normalize();
      const ro = (m * a.z) / 2 / Math.sin(a.cone);
      const c = apex.clone().addScaledVector(a.d, ro * Math.cos(a.cone)).addScaledVector(across, ro * Math.sin(a.cone));
      const t = a.d.clone().cross(b.d).normalize();
      const row = new Map<number, number>();
      let worst = 0;
      const addChain = (steps: Step[], sgn: number) => {
        for (const s of steps) {
          const x = s.d.clone().cross(c.clone().sub(s.o)).dot(t) / (m / 2);
          const k = Math.round(x);
          worst = Math.max(worst, Math.abs(x - k));
          row.set(s.u, (row.get(s.u) ?? 0) + sgn * k);
        }
      };
      addChain(chain(a.key), 1);
      addChain(chain(b.key), -1);
      if (worst > SNAP) {
        notes.push({ kind: "near", what: "mesh", gapMm: round3((worst * m) / 2), uids: [a.uid, b.uid],
          message: `The gears of ${label(a.uid)} and ${label(b.uid)} are ${round3((worst * m) / 2)} mm out of true mesh, so they are not driven together.` });
        continue;
      }
      for (const [u, v] of [...row]) if (v === 0) row.delete(u);
      if (row.size) eqs.push({ row, uids: [a.uid, b.uid], keys: [a.key, b.key] });
    }
  }

  // ---- components of the unknowns ----
  const cu = new UF();
  for (const e of eqs) {
    const us = [...e.row.keys()];
    for (const u of us.slice(1)) cu.union(String(us[0]), String(u));
  }
  for (const [key, u] of planetU) {
    const ck = cageKey(nodes.get(key)!.uid);
    const rot = ck ? rotorOf.get(uf.find(ck)) : undefined;
    if (rot) cu.union(String(u), String(rot.u));
  }
  const compOf = (u: number) => cu.find(String(u));
  const compUnknowns = (u: number) => {
    const c = compOf(u);
    const out: number[] = [];
    for (let i = 0; i < nU; i++) if (compOf(i) === c) out.push(i);
    return out;
  };

  /** Rates of one component with x[input] = 1, or "forced" when the input cannot move. */
  const solve = (input: number, eqList: Eq[] = eqs): { x: Map<number, Q>; extra: number[][] } | "forced" => {
    const cols = compUnknowns(input);
    const col = new Map(cols.map((u, i) => [u, i]));
    const rows = eqList.filter((e) => [...e.row.keys()].some((u) => col.has(u))).map((e) => {
      const r: Q[] = cols.map(() => R.ZERO);
      for (const [u, v] of e.row) r[col.get(u)!] = R.q(v);
      return r;
    });
    const { basis } = R.nullSpace(rows, cols.length);
    const ii = col.get(input)!;
    const pick = basis.findIndex((v) => !R.isZero(v[ii]));
    if (pick < 0) return "forced";
    const s = R.div(R.UNIT, basis[pick][ii]);
    const x = new Map<number, Q>();
    cols.forEach((u, i) => x.set(u, R.mul(basis[pick][i], s)));
    // other null directions: subtract their input component so each is a pure extra freedom
    const extra = basis
      .filter((_, k) => k !== pick)
      .map((v) => cols.filter((_, i) => !R.isZero(R.sub(v[i], R.mul(v[ii], R.mul(basis[pick][i], s))))));
    return { x, extra };
  };

  const fail = (reason: "nothing" | "locked", message: string, conflict?: number[]): RunPlan => ({
    ok: false, reason, message, conflict, motions: [], rates: {}, notes,
  });

  if (!rotors.length && !jammed.size) return fail("nothing", "Nothing in this build can turn.");

  // ---- input ----
  const inputKey = (() => {
    const pickKey = (x?: { uid: number; body?: string }) => {
      if (!x || !byUid.has(x.uid)) return null;
      const k = `${x.uid}:${x.body ?? mainOf(x.uid)}`;
      return nodes.has(k) ? k : null;
    };
    return pickKey(opts.input) ?? pickKey(opts.run);
  })();

  const nameList = (uids: number[]) => [...new Set(uids)].map(label).join(", ");
  const lockPath = (from: string): number[] => {
    // shortest lock path from a body to a frame or held body
    const seen = new Map<string, string | null>([[from, null]]);
    const queue = [from];
    while (queue.length) {
      const k = queue.shift()!;
      const n = nodes.get(k);
      if (n && (n.frame || held.has(k))) {
        const out: number[] = [];
        for (let c: string | null = k; c; c = seen.get(c) ?? null) out.unshift(nodes.get(c)!.uid);
        return out;
      }
      for (const m of adj.get(k) ?? []) if (!seen.has(m)) { seen.set(m, k); queue.push(m); }
    }
    return [nodes.get(from)!.uid];
  };

  const unknownOf = (key: string): number | null => {
    const n = nodes.get(key)!;
    if (n.role === "planet") return planetU.get(key)!;
    return rotorOf.get(uf.find(key))?.u ?? null;
  };

  let inKey = inputKey;
  if (inKey) {
    if (isGround(inKey) && nodes.get(inKey)!.role !== "planet") {
      const path = lockPath(inKey);
      return fail("locked", `This build cannot turn: ${nameList(path)} hold ${label(nodes.get(inKey)!.uid)} to the frame.`, [...new Set(path)]);
    }
    const jam = jammed.get(uf.find(inKey));
    if (jam) return fail("locked", `This build cannot turn: ${nameList(jam)} would have to turn about two different axes.`, [...new Set(jam)]);
    if (unknownOf(inKey) === null) return fail("nothing", `${label(nodes.get(inKey)!.uid)} has no axis to turn about.`);
  } else {
    // defaults: the slowest rotor holding a crank, else the slowest rotor of the largest component
    const rel = new Map<number, Q>();
    const comps = new Map<string, number[]>();
    for (const r of rotors) (comps.get(compOf(r.u)) ?? comps.set(compOf(r.u), []).get(compOf(r.u))!).push(r.u);
    for (const us of comps.values()) {
      for (const u of us) {
        const s = solve(u);
        if (s === "forced") continue;
        for (const [k, v] of s.x) rel.set(k, v);
        break;
      }
    }
    const size = (u: number) => compUnknowns(u).length;
    const slow = (cands: Rotor[]) =>
      cands
        .filter((r) => rel.has(r.u) && !R.isZero(rel.get(r.u)!))
        .sort((a, b) => size(b.u) - size(a.u) || (R.lessAbs(rel.get(a.u)!, rel.get(b.u)!) ? -1 : R.lessAbs(rel.get(b.u)!, rel.get(a.u)!) ? 1 : a.u - b.u))[0];
    const crank = rotors.filter((r) => r.bodies.some((b) => partMech.get(b.uid)?.input === "crank"));
    const chosen = slow(crank) ?? slow(rotors) ?? rotors[0];
    if (!chosen) {
      const jam = [...jammed.values()][0];
      return fail("locked", `This build cannot turn: ${nameList(jam)} would have to turn about two different axes.`, [...new Set(jam)]);
    }
    inKey = representative(chosen, partMech).key;
  }

  const inU = unknownOf(inKey)!;
  const sol = solve(inU);
  if (sol === "forced") {
    // re-add the equations breadth-first from the input; the one that takes the last freedom names the loop
    const order: Eq[] = [];
    const reached = new Set<number>([inU]);
    const left = eqs.filter((e) => [...e.row.keys()].some((u) => compOf(u) === compOf(inU)));
    let grew = true;
    while (grew) {
      grew = false;
      for (const e of left) {
        if (order.includes(e) || ![...e.row.keys()].some((u) => reached.has(u))) continue;
        order.push(e);
        for (const u of e.row.keys()) reached.add(u);
        grew = true;
      }
    }
    let culprit: Eq | null = null;
    for (let i = 1; i <= order.length; i++) {
      if (solve(inU, order.slice(0, i)) === "forced") { culprit = order[i - 1]; break; }
    }
    const uids: number[] = [nodes.get(inKey)!.uid];
    for (const k of culprit?.keys ?? []) {
      uids.push(nodes.get(k)!.uid);
      const n = nodes.get(k)!;
      const why = n.role === "planet" ? cageKey(n.uid) : k;
      if (why && isGround(why) && !nodes.get(why)!.frame) uids.push(...lockPath(why));
    }
    const conflict = [...new Set(uids)];
    return fail("locked", `This build cannot turn: ${nameList(conflict)} lock the gears against each other.`, conflict);
  }

  // ---- direction ----
  const inChain = chain(inKey);
  const inDir = inChain[inChain.length - 1].d;
  let sgn = 1;
  const w = opts.w ?? opts.run?.w;
  const angVel = (key: string, s: number) => {
    const out = new THREE.Vector3();
    for (const st of chain(key)) {
      const r = sol.x.get(st.u);
      if (r) out.addScaledVector(st.d, s * R.toNumber(r));
    }
    return out;
  };
  if (w && w.length === 3) {
    sgn = v3(w).dot(inDir) < 0 ? -1 : 1;
  } else {
    for (const p of placed) {
      const mp = partMech.get(p.uid)!;
      if (mp.output !== "fan" || !mp.sense) continue;
      const om = angVel(`${p.uid}:${mainOf(p.uid)}`, 1);
      if (om.lengthSq() < 1e-12) continue;
      const sense = v3(mp.sense).applyMatrix3(new THREE.Matrix3().setFromMatrix4(p.matrix));
      sgn = om.dot(sense) < 0 ? -1 : 1;
      break;
    }
  }
  const sq = R.q(sgn);
  const x = new Map<number, Q>();
  for (const [u, v] of sol.x) x.set(u, R.mul(v, sq));

  // ---- notes: undriven, free, jammed ----
  const inComp = compOf(inU);
  const undriven = new Set<number>();
  for (const r of rotors) if (compOf(r.u) !== inComp) for (const b of r.bodies) undriven.add(b.uid);
  if (undriven.size) {
    const u = [...undriven];
    notes.push({ kind: "undriven", uids: u, message: `${u.length} part${u.length === 1 ? " is" : "s are"} not driven: ${nameList(u)}.` });
  }
  const freeUids = new Set<number>();
  for (const cols of sol.extra) {
    for (const u of cols) {
      const o = uOwner[u];
      if (o.kind === "rotor") o.rotor!.bodies.forEach((b) => freeUids.add(b.uid));
      else freeUids.add(nodes.get(o.key!)!.uid);
    }
  }
  if (freeUids.size) {
    const u = [...freeUids];
    notes.push({ kind: "free", uids: u, message: `${nameList(u)} can turn freely: nothing sets ${u.length === 1 ? "its" : "their"} speed.` });
  }
  for (const pair of jammed.values()) {
    notes.push({ kind: "jammed", uids: [...new Set(pair)], message: `${nameList(pair)} are joined across two axes and cannot turn.` });
  }

  // ---- motions and rates ----
  const motions: RunMotion[] = [];
  const rates: Record<string, { n: string; d: string }> = {};
  for (const n of nodes.values()) {
    const steps: RunStep[] = [];
    // a sun turns, and planets orbit, about their own core's stage axis (collinear with the
    // rotor's line within 0.6 mm, but each core's own keeps its gears centred in its ring)
    const ownLine = (b: BodyNode, rot: Rotor) => (b.joint ? b.joint.o : rot.line.o);
    if (n.role === "planet") {
      const ck = cageKey(n.uid);
      const rot = ck ? rotorOf.get(uf.find(ck)) : undefined;
      if (rot && x.has(rot.u)) steps.push(step(ownLine(nodes.get(ck!)!, rot), rot.line.d, x.get(rot.u)!));
      const pu = planetU.get(n.key)!;
      if (x.has(pu)) steps.push(step(n.joint!.o, planetDir(n), x.get(pu)!));
    } else {
      const rot = rotorOf.get(uf.find(n.key));
      if (rot && x.has(rot.u)) steps.push(step(n.role === "sun" ? ownLine(n, rot) : rot.line.o, rot.line.d, x.get(rot.u)!));
    }
    const moving = steps.filter((s) => s.rate !== 0);
    // signed against the input's direction where the axes are parallel (they are in every
    // planetary build), so a flipped core still reads 1296/49 and not -1296/49
    const wIn = inDir.clone().multiplyScalar(sgn);
    let total = R.ZERO;
    for (const s of steps) {
      const along = v3(s.dir).dot(wIn);
      const r = R.q(BigInt(s.q.n), BigInt(s.q.d));
      total = R.add(total, Math.abs(along) > 0.5 && along < 0 ? R.neg(r) : r);
    }
    if (!n.virtual) rates[n.key] = R.toPlain(total);
    if (moving.length && !n.virtual) motions.push({ key: n.key, uid: n.uid, body: n.id, steps });
  }

  // ---- ratio: the rotor farthest from the input ----
  const dist = new Map<number, number>([[inU, 0]]);
  const queue = [inU];
  while (queue.length) {
    const u = queue.shift()!;
    const nb = new Set<number>();
    for (const e of eqs) if (e.row.has(u)) for (const k of e.row.keys()) nb.add(k);
    for (const [key, pu] of planetU) {
      const ck = cageKey(nodes.get(key)!.uid);
      const rot = ck ? rotorOf.get(uf.find(ck)) : undefined;
      if (rot && (rot.u === u || pu === u)) { nb.add(rot.u); nb.add(pu); }
    }
    for (const k of nb) if (!dist.has(k)) { dist.set(k, dist.get(u)! + 1); queue.push(k); }
  }
  let far: Rotor | null = null;
  for (const r of rotors) {
    if (!dist.has(r.u) || r.u === inU) continue;
    if (!far || dist.get(r.u)! > dist.get(far.u)! || (dist.get(r.u) === dist.get(far.u) && R.lessAbs(x.get(far.u)!, x.get(r.u)!))) far = r;
  }
  let ratio: RunPlan["ratio"];
  if (far && x.has(far.u)) {
    const rep = outermost(far);
    const a = R.abs(x.get(far.u)!);
    ratio = { key: rep.key, uid: rep.uid, body: rep.id, ...R.toPlain(a), value: R.toNumber(a), end: !!outerEnd(far) };
  }

  const inNode = nodes.get(inKey)!;
  const inRotor = rotorOf.get(uf.find(inKey));
  const inEnd = inNode.role !== "planet" && inRotor ? outermost(inRotor) : inNode;
  return {
    ok: true,
    input: { uid: inNode.uid, body: inNode.id, key: inKey },
    inputEnd: { uid: inEnd.uid, body: inEnd.id, key: inEnd.key },
    w: arr(inDir.clone().multiplyScalar(sgn)),
    motions,
    rates,
    ratio,
    notes,
  };
}

function step(o: THREE.Vector3, d: THREE.Vector3, r: Q): RunStep {
  return { origin: arr(o), dir: arr(d), rate: R.toNumber(r), q: R.toPlain(r) };
}

function round3(x: number) {
  return Math.round(x * 1000) / 1000;
}

/** The body that stands for a rotor: a crank or fan part first, then any real (not virtual) body. */
function representative(r: { bodies: BodyNode[] }, partMech: Map<number, MechPart>): BodyNode {
  const real = r.bodies.filter((b) => !b.virtual);
  return (
    real.find((b) => partMech.get(b.uid)?.input === "crank" && b.role === "main") ??
    real.find((b) => partMech.get(b.uid)?.output === "fan") ??
    real.find((b) => b.role === "main" && !partMech.get(b.uid)?.meshes.length) ??
    real[0] ??
    r.bodies[0]
  );
}

/** The pose of a body at input angle theta (radians): R(step1) * R(step2) * ... * M0. */
export function poseAt(m0: THREE.Matrix4, steps: RunStep[], theta: number): THREE.Matrix4 {
  const out = new THREE.Matrix4();
  const t = new THREE.Matrix4();
  for (const s of steps) {
    const o = v3(s.origin);
    const r = new THREE.Matrix4().makeRotationAxis(v3(s.dir).normalize(), s.rate * theta);
    t.makeTranslation(o.x, o.y, o.z).multiply(r).multiply(new THREE.Matrix4().makeTranslation(-o.x, -o.y, -o.z));
    out.multiply(t);
  }
  return out.multiply(m0);
}
