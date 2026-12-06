// Do two placed parts run into each other?
//
// Each part gets a BVH and a set of points spread over its surface. Two parts
// collide when surface points of one lie inside the other, deeper than a small
// tolerance, so faces that only touch do not count. Points inside a "clear zone"
// are skipped: a shaft belongs inside its socket and a pin inside its hole.
import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";
import type { ConnectorType, Placed, WorldConn } from "./build3d.ts";
import { worldConnectors } from "./build3d.ts";

export interface Solid {
  geometry: THREE.BufferGeometry;
  bvh: MeshBVH;
  /** surface sample points, part frame */
  samples: Float32Array;
  box: THREE.Box3;
}

/** Deeper than this (mm) counts as running into each other. Press fits and touching faces stay below it. */
export const DEPTH_TOL = 0.45;
const MIN_HITS = 4;
/** how far a snap tip's tab reaches past the socket floor, mm */
const TAB = 7;

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleSurface(pos: Float32Array): Float32Array {
  const n = pos.length / 9;
  const cum = new Float64Array(n);
  let total = 0;
  for (let t = 0; t < n; t++) {
    const i = t * 9;
    const ux = pos[i + 3] - pos[i], uy = pos[i + 4] - pos[i + 1], uz = pos[i + 5] - pos[i + 2];
    const vx = pos[i + 6] - pos[i], vy = pos[i + 7] - pos[i + 1], vz = pos[i + 8] - pos[i + 2];
    total += 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    cum[t] = total;
  }
  const count = Math.max(400, Math.min(3500, Math.round(total / 5)));
  const out = new Float32Array(count * 3);
  const rand = rng(n * 7919 + 13);
  for (let k = 0; k < count; k++) {
    const r = rand() * total;
    let lo = 0, hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] < r) lo = mid + 1;
      else hi = mid;
    }
    const i = lo * 9;
    let u = rand(), v = rand();
    if (u + v > 1) {
      u = 1 - u;
      v = 1 - v;
    }
    const w = 1 - u - v;
    out[k * 3] = pos[i] * w + pos[i + 3] * u + pos[i + 6] * v;
    out[k * 3 + 1] = pos[i + 1] * w + pos[i + 4] * u + pos[i + 7] * v;
    out[k * 3 + 2] = pos[i + 2] * w + pos[i + 5] * u + pos[i + 8] * v;
  }
  return out;
}

export function makeSolid(geometry: THREE.BufferGeometry): Solid {
  // sample before the BVH adds an index and reorders triangles
  const soup = (geometry.getAttribute("position").array as Float32Array).slice();
  const samples = sampleSurface(soup);
  const bvh = new MeshBVH(geometry);
  (geometry as THREE.BufferGeometry & { boundsTree?: MeshBVH }).boundsTree = bvh;
  geometry.computeBoundingBox();
  return { geometry, bvh, samples, box: geometry.boundingBox!.clone() };
}

export interface Zone {
  p: THREE.Vector3;
  d: THREE.Vector3;
  r: number;
  half: number;
}

const inZone = (z: Zone, x: number, y: number, c: number) => {
  const vx = x - z.p.x, vy = y - z.p.y, vz = c - z.p.z;
  const along = vx * z.d.x + vy * z.d.y + vz * z.d.z;
  if (Math.abs(along) > z.half) return false;
  return vx * vx + vy * vy + vz * vz - along * along <= z.r * z.r;
};

/**
 * Clear zones between two parts: wherever a shaft of one lies on the line of a socket
 * of the other, the socket's length is clear; wherever a pin lies in a pin socket,
 * the pin's length is clear.
 */
export function clearZones(a: WorldConn[], b: WorldConn[], types: Record<string, ConnectorType>): Zone[] {
  const zones: Zone[] = [];
  const add = (m: WorldConn, f: WorldConn) => {
    if (m.def.type !== f.def.type || m.def.gender !== "male" || f.def.gender !== "female") return;
    if (Math.abs(m.axis.dot(f.axis)) < 0.985) return;
    const v = m.pos.clone().sub(f.pos);
    const along = v.dot(f.axis);
    const radial = Math.sqrt(Math.max(0, v.lengthSq() - along * along));
    if (radial > 0.6) return;
    const r = types[f.def.type]?.clearRadius ?? 5;
    if (f.def.type === "shaft5") {
      // the socket runs from this end into the part (open end) or back out toward the opening (floor)
      const len = f.def.length ?? 10;
      const dir = f.def.stop === "floor" ? 1 : -1;
      zones.push({ p: f.pos.clone().addScaledVector(f.axis, (dir * len) / 2), d: f.axis.clone(), r, half: len / 2 + 0.7 });
      // a socket on a body that turns inside its part (a printed sun gear) can always be
      // turned to let the tip's tab through its floor slot
      if (f.def.free && f.def.stop === "floor" && m.def.stop === "tip") {
        zones.push({ p: f.pos.clone().addScaledVector(f.axis, -TAB / 2), d: f.axis.clone(), r, half: TAB / 2 + 0.7 });
      }
    } else {
      if (Math.abs(along) > 3) return;
      zones.push({ p: m.pos.clone(), d: f.axis.clone(), r, half: (m.def.length ?? 10) / 2 + 0.6 });
    }
  };
  for (const x of a) for (const y of b) {
    add(x, y);
    add(y, x);
  }
  return zones;
}

const _ray = new THREE.Ray();
const _p = new THREE.Vector3();
const _w = new THREE.Vector3();
const _target = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };
const DIRS = [new THREE.Vector3(0.577, 0.577, 0.577), new THREE.Vector3(-0.21, 0.37, -0.905).normalize()];

function insideDeep(s: Solid, p: THREE.Vector3): boolean {
  const hit = s.bvh.closestPointToPoint(p, _target);
  if (!hit || hit.distance < DEPTH_TOL) return false;
  for (const d of DIRS) {
    _ray.origin.copy(p);
    _ray.direction.copy(d);
    const hits = s.bvh.raycast(_ray, THREE.DoubleSide);
    // a ray through a shared edge reports both triangles: count distinct distances
    const ds = hits.map((h) => h.distance).sort((x, y) => x - y);
    let n = 0, last = -1;
    for (const x of ds) {
      if (x - last > 1e-4) n++;
      last = x;
    }
    if (n % 2 === 0) return false;
  }
  return true;
}

function countInside(a: Solid, ma: THREE.Matrix4, b: Solid, mb: THREE.Matrix4, zones: Zone[]): number {
  const toB = mb.clone().invert().multiply(ma);
  const box = b.box.clone().expandByScalar(-DEPTH_TOL);
  let n = 0;
  const s = a.samples;
  for (let i = 0; i < s.length; i += 3) {
    _p.set(s[i], s[i + 1], s[i + 2]).applyMatrix4(toB);
    if (!box.containsPoint(_p)) continue;
    if (zones.length) {
      _w.set(s[i], s[i + 1], s[i + 2]).applyMatrix4(ma);
      let clear = false;
      for (const z of zones) {
        if (inZone(z, _w.x, _w.y, _w.z)) {
          clear = true;
          break;
        }
      }
      if (clear) continue;
    }
    if (insideDeep(b, _p)) {
      n++;
      if (n >= MIN_HITS * 3) break;
    }
  }
  return n;
}

export interface Body {
  part: Placed;
  solid: Solid;
}

function worldBox(b: Body): THREE.Box3 {
  return b.solid.box.clone().applyMatrix4(b.part.matrix);
}

/**
 * Pairs of parts that run into each other. Only pairs with a part from `check` are
 * tested (all pairs when omitted). Parts of one ready-made group are designed to fit
 * and are skipped unless one of them was changed.
 */
export function findCollisions(
  bodies: Body[],
  types: Record<string, ConnectorType>,
  check?: Set<number>,
  changed?: Set<number>,
  /** stop once this many pairs are found (1: "does anything collide?") */
  stopAt = Infinity,
): [number, number][] {
  const out: [number, number][] = [];
  const boxes = bodies.map(worldBox);
  const conns = bodies.map((b) => worldConnectors(b.part));
  for (let i = 0; i < bodies.length; i++) {
    for (let j = i + 1; j < bodies.length; j++) {
      const A = bodies[i], B = bodies[j];
      if (check && !check.has(A.part.uid) && !check.has(B.part.uid)) continue;
      if (
        A.part.group !== null && A.part.group === B.part.group &&
        !(changed?.has(A.part.uid) || changed?.has(B.part.uid))
      ) continue;
      if (!boxes[i].intersectsBox(boxes[j])) continue;
      const zones = clearZones(conns[i], conns[j], types);
      const n = countInside(A.solid, A.part.matrix, B.solid, B.part.matrix, zones) +
        countInside(B.solid, B.part.matrix, A.solid, A.part.matrix, zones);
      if (n >= MIN_HITS) {
        out.push([A.part.uid, B.part.uid]);
        if (out.length >= stopAt) return out;
      }
    }
  }
  return out;
}
