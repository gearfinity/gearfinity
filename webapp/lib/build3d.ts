// Free-form 3D build tool: the connector model and the math that joins parts.
//
// Every part carries connectors (data/connectors.json, generated from the STLs
// by scripts/connectors/detect.py). A connector has a type, a gender, a position,
// an axis that points out of the part toward its mate, and a clock direction for
// turning. Two connectors mate when their types match, their genders complement
// each other, their positions meet and their axes oppose. Nothing here knows a
// part by name, so new parts and, later, user-made shapes that carry connectors
// join the same way.
import * as THREE from "three";

export type Gender = "male" | "female" | "neutral";

export interface ConnectorDef {
  id: string;
  type: string;
  gender: Gender;
  /** shaft ends: male "flange" | "tip", female "open" | "floor" */
  stop?: string;
  pos: number[];
  axis: number[];
  clock: number[];
  /** turns that give a different fit; 0 = any angle */
  steps: number;
  /** pattern connectors: the member points */
  points?: number[][];
  members?: string[];
  /** shaft body or socket length, mm */
  length?: number;
  /** socket on a body that turns inside its part (the sun gear of a printed core) */
  free?: boolean;
  method?: string;
  confidence?: string;
  note?: string;
}

export interface PartConnectors {
  id: string;
  file: string;
  bbox: number[][];
  connectors: ConnectorDef[];
}

export interface ConnectorType {
  name: string;
  clearRadius: number;
  tipPlay?: number;
  pin?: string;
}

export interface ModuleDef {
  id: string;
  name: string;
  blurb: string;
  /** spin: this part turns on an axis (group frame) together with the parts sharing its key */
  parts: { part: string; matrix: number[]; spin?: { key: string; origin: number[]; dir: number[] } }[];
}

/** A part that may turn on an axis (given in its own frame) with the group parts sharing its key. */
export interface Spin {
  key: string;
  origin: THREE.Vector3;
  dir: THREE.Vector3;
}

export interface CustomShaft {
  kind: string;
  baseId: string;
  optionId: string;
  length: number;
}

export interface Placed {
  uid: number;
  partId: string;
  file: string;
  /** part frame -> build frame (mm, Z up) */
  matrix: THREE.Matrix4;
  /** parts placed together as one group share this number */
  group: number | null;
  groupName?: string;
  connectors: ConnectorDef[];
  custom?: CustomShaft;
  /** swapped or resized after it was placed: no longer assumed to fit its group */
  modified?: boolean;
  spin?: Spin;
}

export interface WorldConn {
  owner: number;
  partId: string;
  def: ConnectorDef;
  pos: THREE.Vector3;
  axis: THREE.Vector3;
  clock: THREE.Vector3;
  points?: THREE.Vector3[];
}

const POS_TOL = 0.5;
const TIP_TOL = 0.9;
const POINT_TOL = 0.35;
const OPPOSED = -0.985;

const v3 = (a: number[]) => new THREE.Vector3(a[0], a[1], a[2]);

export function toWorld(def: ConnectorDef, m: THREE.Matrix4, owner = 0, partId = ""): WorldConn {
  const n = new THREE.Matrix3().setFromMatrix4(m);
  return {
    owner,
    partId,
    def,
    pos: v3(def.pos).applyMatrix4(m),
    axis: v3(def.axis).applyMatrix3(n).normalize(),
    clock: v3(def.clock).applyMatrix3(n).normalize(),
    points: def.points?.map((p) => v3(p).applyMatrix4(m)),
  };
}

export function worldConnectors(p: Placed): WorldConn[] {
  return p.connectors.map((d) => toWorld(d, p.matrix, p.uid, p.partId));
}

/** A copy of a connector moved by a matrix (used to express a group's connectors in the group frame). */
export function moveDef(def: ConnectorDef, m: THREE.Matrix4): ConnectorDef {
  const w = toWorld(def, m);
  return {
    ...def,
    pos: w.pos.toArray(),
    axis: w.axis.toArray(),
    clock: w.clock.toArray(),
    points: w.points?.map((p) => p.toArray()),
  };
}

const SHAFT_STOPS: Record<string, string> = { flange: "open", tip: "floor" };

/** Can these two connector kinds mate at all (before looking at where they are)? */
export function canMate(a: ConnectorDef, b: ConnectorDef): boolean {
  if (a.type !== b.type) return false;
  if (a.gender === "neutral" || b.gender === "neutral") return a.gender === b.gender;
  if (a.gender === b.gender) return false;
  if (a.stop || b.stop) {
    const male = a.gender === "male" ? a : b;
    const female = a.gender === "male" ? b : a;
    if (SHAFT_STOPS[male.stop ?? ""] !== female.stop) return false;
  }
  return true;
}

/** Where the incoming connector must sit: on the target, or a little short of a socket floor for a snap tip. */
function seatPoint(target: WorldConn, incoming: ConnectorDef, types: Record<string, ConnectorType>): THREE.Vector3 {
  const play = types[target.def.type]?.tipPlay ?? 0;
  const tip = target.def.stop === "tip" || incoming.stop === "tip";
  return tip && play ? target.pos.clone().addScaledVector(target.axis, play) : target.pos.clone();
}

function basis(x: THREE.Vector3, z: THREE.Vector3): THREE.Matrix4 {
  const zz = z.clone().normalize();
  // make the clock square to the axis; pick any square direction if it is missing
  let xx = x.clone().addScaledVector(zz, -x.dot(zz));
  if (xx.lengthSq() < 1e-8) {
    xx = Math.abs(zz.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    xx.addScaledVector(zz, -xx.dot(zz));
  }
  xx.normalize();
  const yy = new THREE.Vector3().crossVectors(zz, xx);
  return new THREE.Matrix4().makeBasis(xx, yy, zz);
}

/** Frame matrix that puts `incoming` (given in its own frame) onto `target`, turned by `angle` about the axis. */
function mateMatrix(target: WorldConn, incoming: ConnectorDef, angle: number, seat: THREE.Vector3): THREE.Matrix4 {
  const zA = target.axis;
  const xA = new THREE.Vector3().setFromMatrixColumn(basis(target.clock, zA), 0).applyAxisAngle(zA, angle);
  const to = basis(xA, zA.clone().negate());
  const from = basis(v3(incoming.clock), v3(incoming.axis));
  const R = to.multiply(from.transpose());
  const p = v3(incoming.pos).applyMatrix4(R);
  R.setPosition(seat.x - p.x, seat.y - p.y, seat.z - p.z);
  return R;
}

// ---- pin patterns: every way one point set lands on another ----
interface PatternFit {
  angle: number;
  tx: number;
  ty: number;
  count: number;
}
const fitCache = new Map<string, PatternFit[]>();

function patternFits(a2: number[][], b2: number[][]): PatternFit[] {
  const fits: PatternFit[] = [];
  const nA = a2.length, nB = b2.length;
  const need = Math.max(2, Math.min(3, nA, nB));
  for (let i = 0; i < nB; i++) {
    for (let j = i + 1; j < nB; j++) {
      const dbx = b2[j][0] - b2[i][0], dby = b2[j][1] - b2[i][1];
      const db = Math.hypot(dbx, dby);
      if (db < 1) continue;
      const angB = Math.atan2(dby, dbx);
      for (let k = 0; k < nA; k++) {
        for (let l = 0; l < nA; l++) {
          if (k === l) continue;
          const dax = a2[l][0] - a2[k][0], day = a2[l][1] - a2[k][1];
          if (Math.abs(Math.hypot(dax, day) - db) > 0.25) continue;
          const ang = Math.atan2(day, dax) - angB;
          const c = Math.cos(ang), s = Math.sin(ang);
          const tx = a2[k][0] - (c * b2[i][0] - s * b2[i][1]);
          const ty = a2[k][1] - (s * b2[i][0] + c * b2[i][1]);
          let known = false;
          for (const f of fits) {
            let d = Math.abs(f.angle - ang) % (2 * Math.PI);
            if (d > Math.PI) d = 2 * Math.PI - d;
            if (d < 0.01 && Math.abs(f.tx - tx) < 0.2 && Math.abs(f.ty - ty) < 0.2) {
              known = true;
              break;
            }
          }
          if (known) continue;
          let count = 0;
          for (let m = 0; m < nB; m++) {
            const x = c * b2[m][0] - s * b2[m][1] + tx;
            const y = s * b2[m][0] + c * b2[m][1] + ty;
            for (let n = 0; n < nA; n++) {
              if (Math.abs(a2[n][0] - x) < POINT_TOL && Math.abs(a2[n][1] - y) < POINT_TOL) {
                count++;
                break;
              }
            }
          }
          if (count >= need) fits.push({ angle: ang, tx, ty, count });
        }
      }
    }
  }
  if (!fits.length) return fits;
  const best = Math.max(...fits.map((f) => f.count));
  const norm = (a: number) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  return fits
    .filter((f) => f.count === best)
    .sort((p, q) => Math.hypot(p.tx, p.ty) - Math.hypot(q.tx, q.ty) || norm(p.angle) - norm(q.angle));
}

function patternMatrices(target: WorldConn, incoming: ConnectorDef, key: string): THREE.Matrix4[] {
  if (!target.points || !incoming.points) return [];
  const base = mateMatrix(target, incoming, 0, target.pos);
  const frame = basis(target.clock, target.axis);
  const xA = new THREE.Vector3().setFromMatrixColumn(frame, 0);
  const yA = new THREE.Vector3().setFromMatrixColumn(frame, 1);
  let fits = fitCache.get(key);
  if (!fits) {
    const to2 = (p: THREE.Vector3) => {
      const d = p.clone().sub(target.pos);
      return [d.dot(xA), d.dot(yA)];
    };
    const a2 = target.points.map(to2);
    const b2 = incoming.points.map((p) => to2(v3(p).applyMatrix4(base)));
    fits = patternFits(a2, b2);
    fitCache.set(key, fits);
  }
  return fits.map((f) => {
    const turn = new THREE.Matrix4().makeRotationAxis(target.axis, f.angle);
    // turn about the pattern origin, then shift in the face plane
    const p = target.pos.clone().applyMatrix4(turn);
    const shift = target.pos.clone().sub(p).addScaledVector(xA, f.tx).addScaledVector(yA, f.ty);
    turn.setPosition(shift);
    return turn.multiply(base);
  });
}

/**
 * Every placement of the incoming frame that mates `incoming` (a connector given in
 * that frame) with `target`. One entry per distinct turn.
 */
export function mateOptions(
  target: WorldConn,
  incoming: ConnectorDef,
  types: Record<string, ConnectorType>,
  cacheKey: string,
): THREE.Matrix4[] {
  if (!canMate(target.def, incoming)) return [];
  if (target.def.gender === "neutral") return patternMatrices(target, incoming, cacheKey);
  const seat = seatPoint(target, incoming, types);
  const a = target.def.steps, b = incoming.steps;
  const n = a === 0 || b === 0 ? 8 : Math.max(a, b, 1);
  const out: THREE.Matrix4[] = [];
  for (let k = 0; k < n; k++) out.push(mateMatrix(target, incoming, (2 * Math.PI * k) / n, seat));
  return out;
}

// ---- what is joined to what in the current build ----
export interface MatePair {
  a: WorldConn;
  b: WorldConn;
  /** pattern mates: the points that meet */
  points?: THREE.Vector3[];
}

export const connKey = (uid: number, id: string) => `${uid}:${id}`;

/** Do these two world connectors sit on each other? The pair, or null. */
function matePair(a: WorldConn, b: WorldConn, types: Record<string, ConnectorType>): MatePair | null {
  if (a.def.type !== b.def.type || !canMate(a.def, b.def)) return null;
  if (a.axis.dot(b.axis) > OPPOSED) return null;
  if (a.def.gender === "neutral") {
    if (!a.points || !b.points) return null;
    const met: THREE.Vector3[] = [];
    for (const p of a.points) {
      for (const q of b.points) {
        if (p.distanceToSquared(q) < POINT_TOL * POINT_TOL) {
          met.push(p);
          break;
        }
      }
    }
    return met.length >= 2 ? { a, b, points: met } : null;
  }
  const male = a.def.gender === "male" ? a : b;
  const female = a.def.gender === "male" ? b : a;
  const tip = male.def.stop === "tip";
  const play = tip ? (types[a.def.type]?.tipPlay ?? 0) : 0;
  const seat = female.pos.clone().addScaledVector(female.axis, play);
  return male.pos.distanceTo(seat) <= (tip ? TIP_TOL : POS_TOL) ? { a: male, b: female } : null;
}

/** A shaft running through a socket end without being seated on it (it is seated further on). */
export interface ThroughPair {
  shaft: WorldConn;
  socket: WorldConn;
}

/** Find every pair of connectors that sit on each other, wherever the parts came from.
 *  `through` lists the socket ends a shaft runs through (they are taken, see below). */
export function findMates(
  placed: Placed[],
  types: Record<string, ConnectorType>,
): { pairs: MatePair[]; used: Set<string>; through: ThroughPair[] } {
  const all = placed.map((p) => worldConnectors(p));
  const pairs: MatePair[] = [];
  const used = new Set<string>();
  const through: ThroughPair[] = [];
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      for (const a of all[i]) {
        for (const b of all[j]) {
          const m = matePair(a, b, types);
          if (!m) continue;
          pairs.push(m);
          used.add(connKey(a.owner, a.def.id));
          used.add(connKey(b.owner, b.def.id));
        }
      }
    }
  }
  // a socket end with a shaft already running through it is taken, even though the
  // shaft is seated on another end
  for (let i = 0; i < all.length; i++) {
    for (const f of all[i]) {
      if (f.def.type !== "shaft5" || f.def.gender !== "female" || used.has(connKey(f.owner, f.def.id))) continue;
      for (let j = 0; j < all.length && !used.has(connKey(f.owner, f.def.id)); j++) {
        if (j === i) continue;
        for (const m of all[j]) {
          if (m.def.type !== "shaft5" || m.def.gender !== "male" || Math.abs(m.axis.dot(f.axis)) < 0.985) continue;
          const v = f.pos.clone().sub(m.pos);
          // the body lies behind a tip and ahead of a flange
          const along = v.dot(m.axis) * (m.def.stop === "flange" ? 1 : -1);
          const radial = Math.sqrt(Math.max(0, v.lengthSq() - along * along));
          if (radial < 0.6 && along > -0.6 && along < (m.def.length ?? 0) + 0.6) {
            used.add(connKey(f.owner, f.def.id));
            through.push({ shaft: m, socket: f });
            break;
          }
        }
      }
    }
  }
  return { pairs, used, through };
}

/** Mates between two sets of parts only (not within either). Same pair rules as findMates;
 *  `a` is taken to come first in the build, as findMates would order the pair. */
export function crossMates(a: Placed[], b: Placed[], types: Record<string, ConnectorType>): number {
  const wa = a.map((p) => worldConnectors(p));
  const wb = b.map((p) => worldConnectors(p));
  let n = 0;
  for (const ca of wa) {
    for (const cb of wb) {
      for (const x of ca) {
        for (const y of cb) if (matePair(x, y, types)) n++;
      }
    }
  }
  return n;
}

/**
 * Turn the freely turning parts of a group (a crank shaft with its handle, a fan prop)
 * so a keyed shaft end they sit on meets its socket the one way it fits. Groups holding
 * a part from `prefer` are turned first; the other side then already agrees.
 */
export function settleSpin(placed: Placed[], prefer: Set<number>): Placed[] {
  let out = placed;
  const order = [...placed].sort((a, b) => Number(prefer.has(b.uid)) - Number(prefer.has(a.uid)));
  const done = new Set<string>();
  for (const seed of order) {
    if (!seed.spin || seed.group === null) continue;
    const gk = `${seed.group}:${seed.spin.key}`;
    if (done.has(gk)) continue;
    const p = out.find((x) => x.uid === seed.uid)!;
    const origin = p.spin!.origin.clone().applyMatrix4(p.matrix);
    const dir = p.spin!.dir.clone().transformDirection(p.matrix);
    let angle: number | null = null;
    for (const c of worldConnectors(p)) {
      if (angle !== null) break;
      if (c.def.type !== "shaft5" || Math.abs(c.axis.dot(dir)) < 0.985) continue;
      const v = c.pos.clone().sub(origin);
      if (v.lengthSq() - v.dot(dir) ** 2 > 0.36) continue;
      for (const q of out) {
        if (angle !== null) break;
        if (q.group === p.group) continue;
        for (const d of worldConnectors(q)) {
          if (d.def.type !== "shaft5" || !canMate(c.def, d.def)) continue;
          if (c.axis.dot(d.axis) > OPPOSED || c.pos.distanceTo(d.pos) > 1.5) continue;
          const n = Math.max(c.def.steps, d.def.steps);
          if (!n) continue;
          const step = (2 * Math.PI) / n;
          let a = Math.atan2(dir.dot(c.clock.clone().cross(d.clock)), c.clock.dot(d.clock));
          a -= Math.round(a / step) * step;
          angle = a;
          break;
        }
      }
    }
    if (angle === null) continue;
    done.add(gk);
    if (Math.abs(angle) < 0.004) continue;
    const turn = new THREE.Matrix4()
      .makeTranslation(origin.x, origin.y, origin.z)
      .multiply(new THREE.Matrix4().makeRotationAxis(dir, angle))
      .multiply(new THREE.Matrix4().makeTranslation(-origin.x, -origin.y, -origin.z));
    out = out.map((x) => (x.group === p.group && x.spin?.key === p.spin!.key ? { ...x, matrix: turn.clone().multiply(x.matrix) } : x));
  }
  return out;
}

// ---- things waiting to be placed (one part, or a group of parts) ----
export interface PendingPart {
  partId: string;
  file: string;
  /** part frame -> item frame */
  local: THREE.Matrix4;
  connectors: ConnectorDef[];
  custom?: CustomShaft;
  spin?: Spin;
  /** set when an already placed part is being moved */
  uid?: number;
  group?: number | null;
  groupName?: string;
}

export interface PendingItem {
  label: string;
  groupName?: string;
  parts: PendingPart[];
  /** free connectors of the item, in the item frame */
  conns: { part: number; def: ConnectorDef; key: string }[];
}

export function makeItem(label: string, parts: PendingPart[], types: Record<string, ConnectorType>, groupName?: string): PendingItem {
  const temp: Placed[] = parts.map((p, i) => ({
    uid: -1 - i,
    partId: p.partId,
    file: p.file,
    matrix: p.local,
    group: null,
    connectors: p.connectors,
  }));
  const { used } = parts.length > 1 ? findMates(temp, types) : { used: new Set<string>() };
  const conns: PendingItem["conns"] = [];
  parts.forEach((p, i) => {
    for (const d of p.connectors) {
      if (used.has(connKey(-1 - i, d.id))) continue;
      conns.push({ part: i, def: moveDef(d, p.local), key: `${p.partId}${p.custom ? `~${p.custom.length}` : ""}:${d.id}` });
    }
  });
  return { label, parts, conns, groupName };
}

export interface Candidate {
  target: WorldConn;
  /** indexes into item.conns that can mate here */
  conns: number[];
}

/** Free connectors of the build the item could attach to. */
export function candidates(
  placed: Placed[],
  used: Set<string>,
  item: PendingItem,
  types: Record<string, ConnectorType>,
): Candidate[] {
  const out: Candidate[] = [];
  for (const p of placed) {
    for (const t of worldConnectors(p)) {
      if (used.has(connKey(t.owner, t.def.id))) continue;
      const fits: number[] = [];
      item.conns.forEach((c, i) => {
        if (!canMate(t.def, c.def)) return;
        if (t.def.gender === "neutral" && mateOptions(t, c.def, types, `${p.partId}:${t.def.id}|${c.key}`).length === 0) return;
        fits.push(i);
      });
      if (fits.length) out.push({ target: t, conns: fits });
    }
  }
  // a pin socket and the socket facing it share one spot: keep one marker there
  const seen: Candidate[] = [];
  for (const c of out) {
    if (!seen.some((s) => s.target.def.type === c.target.def.type && s.target.pos.distanceTo(c.target.pos) < 0.05 && c.target.def.gender !== "neutral")) {
      seen.push(c);
    }
  }
  return seen;
}

export function optionsFor(c: Candidate, which: number, item: PendingItem, types: Record<string, ConnectorType>): THREE.Matrix4[] {
  const ic = item.conns[c.conns[which % c.conns.length]];
  return mateOptions(c.target, ic.def, types, `${c.target.partId}:${c.target.def.id}|${ic.key}`);
}

// ---- hole patterns that line up across a turning joint ----
/** How a joint that can turn about its axis is offered: the turns at which the pin patterns of
 *  the two faces it brings together coincide, or why there are none. */
export interface PlaceOptions {
  /** item frames, in the order R steps through them */
  frames: THREE.Matrix4[];
  /** "aligned": frames are the turns where facing hole patterns coincide; "none": the faces
   *  have patterns but no turn lines them up (frames are the joint's plain turns); "n/a": no
   *  patterns face each other here (plain turns) */
  align: "aligned" | "none" | "n/a";
}

/** facing pattern planes this far apart still count as meeting; the item is slid along the
 *  axis to close the gap, as long as the joint it hangs on still holds */
const GAP_TOL = 1.0;
const LINE_TOL = 0.6;

/** Does a part's free spin (Placed.spin / PendingPart.spin, part frame) turn about this line? */
function spinsAbout(spin: Spin | undefined, m: THREE.Matrix4, o: THREE.Vector3, d: THREE.Vector3): boolean {
  if (!spin) return false;
  const so = spin.origin.clone().applyMatrix4(m);
  const sd = spin.dir.clone().transformDirection(m);
  if (Math.abs(sd.dot(d)) < 0.985) return false;
  const v = so.sub(o);
  return v.addScaledVector(d, -v.dot(d)).length() < LINE_TOL;
}

/**
 * The placements of `item` on `cand` (through item connector `which`) where it also lines up
 * every pin pattern it brings face to face with a free pattern of the build. The joint may turn
 * freely (a round end, or a part on either side that spins about the axis: a fan prop, a crank)
 * or only in its keyed steps; aligned turns are kept to those steps. Pattern joints themselves
 * (pattern on pattern) are already aligned and come back as "n/a".
 */
export function placeOptions(cur: Placed[], item: PendingItem, cand: Candidate, which: number, types: Record<string, ConnectorType>): PlaceOptions {
  const plain = optionsFor(cand, which, item, types);
  const t = cand.target;
  const ic = item.conns[cand.conns[which % cand.conns.length]];
  if (!plain.length || t.def.gender === "neutral") return { frames: plain, align: "n/a" };
  const F0 = plain[0];
  const axis = t.axis.clone().normalize();
  const origin = t.pos.clone();
  const host = cur.find((p) => p.uid === t.owner);
  const mover = item.parts[ic.part];
  const free =
    t.def.steps === 0 ||
    ic.def.steps === 0 ||
    (!!host && spinsAbout(host.spin, host.matrix, origin, axis)) ||
    (!!mover && spinsAbout(mover.spin, F0.clone().multiply(mover.local), origin, axis));
  const n = Math.max(t.def.steps, ic.def.steps, 1);
  const step = free ? 0 : (2 * Math.PI) / n;

  const { used } = findMates(cur, types);
  const buildPats = cur.flatMap((p) => worldConnectors(p)).filter((w) => w.points && w.def.gender === "neutral" && !used.has(connKey(w.owner, w.def.id)) && Math.abs(w.axis.dot(axis)) > 0.985);
  const itemPats = item.conns.filter((c) => c.def.points && c.def.gender === "neutral").map((c) => toWorld(c.def, F0)).filter((w) => Math.abs(w.axis.dot(axis)) > 0.985);
  // a frame square to the axis, for angles about it
  const u = new THREE.Vector3().setFromMatrixColumn(basis(new THREE.Vector3(1, 0, 0), axis), 0);
  const v = new THREE.Vector3().crossVectors(axis, u);
  const polar = (p: THREE.Vector3) => {
    const d = p.clone().sub(origin);
    const x = d.dot(u), y = d.dot(v);
    return { r: Math.hypot(x, y), a: Math.atan2(y, x), h: d.dot(axis), x, y };
  };
  const norm = (a: number) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  let facing = false;
  const found: { phi: number; count: number; gap: number }[] = [];
  const tip = t.def.stop === "tip" || ic.def.stop === "tip";
  const hold = t.def.type === "shaft5" ? (tip ? TIP_TOL : POS_TOL) : POS_TOL;
  for (const I of itemPats) {
    for (const B of buildPats) {
      if (I.def.type !== B.def.type || I.axis.dot(B.axis) > OPPOSED) continue;
      const pi = I.points!.map(polar), pb = B.points!.map(polar);
      const hi = pi.reduce((s, p) => s + p.h, 0) / pi.length, hb = pb.reduce((s, p) => s + p.h, 0) / pb.length;
      const gap = hb - hi;
      if (Math.abs(gap) > GAP_TOL) continue;
      facing = true;
      // slide no further than the joint allows, and close enough for the holes to meet
      const slid = Math.sign(gap) * Math.min(Math.abs(gap), hold - 0.1);
      if (Math.abs(gap - slid) > POINT_TOL - 0.1) continue;
      const need = Math.max(2, Math.min(3, pi.length, pb.length));
      for (const p of pi) {
        for (const q of pb) {
          if (p.r < 1 || Math.abs(p.r - q.r) > POINT_TOL) continue;
          const phi = norm(q.a - p.a);
          if (found.some((f) => Math.abs(f.phi - phi) < 0.005 || Math.abs(Math.abs(f.phi - phi) - 2 * Math.PI) < 0.005)) continue;
          const c = Math.cos(phi), s = Math.sin(phi);
          let count = 0;
          for (const m of pi) {
            const x = c * m.x - s * m.y, y = s * m.x + c * m.y;
            if (pb.some((k) => Math.hypot(k.x - x, k.y - y) < POINT_TOL)) count++;
          }
          if (count >= need) found.push({ phi, count, gap: slid });
        }
      }
    }
  }
  if (!facing) return { frames: plain, align: "n/a" };
  const rMax = Math.max(1, ...itemPats.flatMap((w) => w.points!.map((p) => polar(p).r)));
  // a keyed shaft end only turns in its steps; when no step lines the holes up, the shaft
  // still turns with whatever carries it (a carrier, a crank), so the holes win and the key
  // is left for that part to meet, as in an assembled gearbox
  const keyed = found.filter((f) => {
    if (!step) return true;
    const k = Math.round(f.phi / step);
    return Math.abs(f.phi - k * step) * rMax < POINT_TOL;
  });
  const ok = keyed.length || t.def.type !== "shaft5" ? keyed : found;
  if (!ok.length) return { frames: plain, align: "none" };
  const best = Math.max(...ok.map((f) => f.count));
  // nearest turn first, then on round the axis
  const off = (a: number) => Math.min(a, 2 * Math.PI - a);
  const start = ok.filter((f) => f.count === best).reduce((m, f) => (off(f.phi) < off(m.phi) - 1e-6 ? f : m)).phi;
  const frames = ok
    .filter((f) => f.count === best)
    .sort((a, b) => norm(a.phi - start) - norm(b.phi - start))
    .map((f) => {
      const slide = origin.clone().addScaledVector(axis, f.gap);
      const turn = new THREE.Matrix4()
        .makeTranslation(slide.x, slide.y, slide.z)
        .multiply(new THREE.Matrix4().makeRotationAxis(axis, f.phi))
        .multiply(new THREE.Matrix4().makeTranslation(-origin.x, -origin.y, -origin.z));
      return turn.multiply(F0);
    });
  return { frames, align: "aligned" };
}

// ---- parts that can stand in for each other ----
/** Family code of a part ID: the letters before the first digit ("DS5O" -> "DS", "PGC5MT" -> "PGC"). */
export function familyOf(id: string): string {
  const m = id.match(/^[A-Za-z]+/);
  return m ? m[0] : id;
}

/** The new part's connector that plays the same role as `old` did. */
export function matchingConnector(old: ConnectorDef, next: ConnectorDef[], oldAll: ConnectorDef[]): ConnectorDef | null {
  const same = (d: ConnectorDef) => d.type === old.type && d.gender === old.gender && d.stop === old.stop;
  const pool = next.filter(same);
  if (!pool.length) return null;
  const rank = oldAll.filter(same).findIndex((d) => d.id === old.id);
  return pool[Math.min(Math.max(rank, 0), pool.length - 1)];
}

/** Of several placements, the one that turns the part least from where it was. */
export function closestTo(options: THREE.Matrix4[], current: THREE.Matrix4): THREE.Matrix4 | null {
  let best: THREE.Matrix4 | null = null;
  let score = -Infinity;
  const q0 = new THREE.Quaternion().setFromRotationMatrix(current);
  const p0 = new THREE.Vector3().setFromMatrixPosition(current);
  for (const o of options) {
    const q = new THREE.Quaternion().setFromRotationMatrix(o);
    const s = Math.abs(q.dot(q0)) - new THREE.Vector3().setFromMatrixPosition(o).distanceTo(p0) * 1e-4;
    if (s > score) {
      score = s;
      best = o;
    }
  }
  return best;
}

// ---- pins a build still needs ----
export interface MissingPin {
  type: string;
  socket: WorldConn;
}

/** Pin sockets that meet a facing socket but hold no pin yet. */
export function missingPins(placed: Placed[], pairs: MatePair[], used: Set<string>): MissingPin[] {
  const out: MissingPin[] = [];
  const byUid = new Map(placed.map((p) => [p.uid, p]));
  for (const m of pairs) {
    if (!m.points) continue;
    const owner = byUid.get(m.a.owner);
    if (!owner) continue;
    const members = new Set(m.a.def.members ?? []);
    for (const w of worldConnectors(owner)) {
      if (!members.has(w.def.id) || used.has(connKey(w.owner, w.def.id))) continue;
      if (!m.points.some((p) => p.distanceTo(w.pos) < 1.0)) continue;
      out.push({ type: w.def.type, socket: w });
    }
  }
  return out;
}

export function matrixFromRowMajor(a: number[]): THREE.Matrix4 {
  const m = new THREE.Matrix4();
  m.set(a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7], a[8], a[9], a[10], a[11], a[12], a[13], a[14], a[15]);
  return m;
}

// ---- where a click on a marker puts the item ----
export interface Fit {
  /** index into the candidate's conns */
  which: number;
  /** index into optionsFor(cand, which) */
  rot: number;
  /** item frame -> build frame */
  frame: THREE.Matrix4;
  /** connectors joined between the item and the build */
  score: number;
  /** each item part's final matrix (part frame -> build frame), in item order, after its spin settles */
  matrices: THREE.Matrix4[];
  /** whether `rot` counts through the turns where hole patterns line up (placeOptions) */
  align?: PlaceOptions["align"];
  /** how many turns R steps through */
  turns?: number;
}

/** The parts the item becomes at `frame`: uids and groups stand in for the real ones
 *  (an item that is being moved keeps its own). */
export function itemAt(item: PendingItem, frame: THREE.Matrix4, uids?: number[], group: number | null = -1): Placed[] {
  return item.parts.map((p, k) => ({
    uid: p.uid ?? uids?.[k] ?? -1 - k,
    partId: p.partId,
    file: p.file,
    matrix: frame.clone().multiply(p.local),
    group: p.uid !== undefined ? (p.group ?? null) : item.parts.length > 1 ? group : null,
    groupName: p.uid !== undefined ? p.groupName : item.groupName,
    connectors: p.connectors,
    custom: p.custom,
    spin: p.spin,
  }));
}

/** The fit a click on this candidate gives: of up to `limit` (12) options, the one that
 *  joins the most connectors between the incoming item and the build. */
export function bestFit(
  cur: Placed[],
  item: PendingItem,
  cand: Candidate,
  types: Record<string, ConnectorType>,
  limit = 12,
): Fit | null {
  let best: Fit | null = null;
  let tried = 0;
  for (let which = 0; which < cand.conns.length && tried < limit; which++) {
    const po = placeOptions(cur, item, cand, which, types);
    const opts = po.frames;
    for (let rot = 0; rot < opts.length && tried < limit; rot++, tried++) {
      const made = itemAt(item, opts[rot]);
      const mine = new Set(made.map((m) => m.uid));
      const next = settleSpin([...cur, ...made], mine);
      const inc = next.filter((m) => mine.has(m.uid));
      // lined-up holes win over any plain turn
      const score = crossMates(next.filter((m) => !mine.has(m.uid)), inc, types) + (po.align === "aligned" ? 1000 : 0);
      if (!best || score > best.score) best = { which, rot, frame: opts[rot], score, matrices: inc.map((m) => m.matrix), align: po.align, turns: opts.length };
    }
  }
  if (best && best.score >= 1000) best.score -= 1000;
  return best;
}
