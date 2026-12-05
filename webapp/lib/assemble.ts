// Interface-based build tool: blocks stack along one shaft axis. Two blocks
// join only where their faces share a matching interface (interfaces.json),
// and where both faces hold a 5:1 shaft socket the joint is filled with a
// drive shaft whose length comes from the socket seats plus the gap.
import type { ShaftKind } from "./shaft";

export type Side = "male" | "female" | "both";
export interface IfaceInfo {
  name: string;
  symmetric?: boolean;
}
export interface Seat {
  name: string;
  flange?: number;
  tip?: number;
}
export interface JointRule {
  kind: ShaftKind;
  lower: "flange" | "tip" | "protrude";
  upper: "flange" | "tip" | "protrude";
  official: string;
  lengthAtNoGap?: number;
  protrudeDefault?: number;
}
export interface AssemblyData {
  interfaces: Record<string, IfaceInfo>;
  seats: Record<string, Seat>;
  joints: Record<string, JointRule>;
}

export interface Face {
  /** structural interfaces on this face: [interface id, side, part that carries it] */
  mounts: [string, Side, string][];
  /** shaft seat id (interfaces.json seats) */
  seat: string;
}

export type BlockKind = "crank" | "stage-m" | "stage-o" | "fan" | "open";

export interface BlockDef {
  kind: BlockKind;
  name: string;
  blurb: string;
  /** where it may go in the stack */
  place: "any" | "end" | "top";
  /** drawn height in the diagram, mm */
  height: number;
  down?: Face;
  up?: Face;
  /** parts for one block: [part id, qty] */
  parts: [string, number][];
  /** a free end: the user's own project, no structural mount needed */
  free?: boolean;
}

const stageFace = (seat: string, core: string): Face => ({
  mounts: [["stage-face", "both", core]],
  seat,
});
const crankFace: Face = {
  mounts: [
    ["stage-face", "both", "CP"],
    ["cover-edge8", "both", "CP"],
  ],
  seat: "crank",
};

export const BLOCKS: BlockDef[] = [
  {
    kind: "stage-m",
    name: "Planetary stage",
    blurb: "One 5:1 stage, middle core.",
    place: "any",
    height: 25,
    down: stageFace("stage-bottom", "PGC5MT"),
    up: stageFace("stage-top", "PGC5MT"),
    parts: [["PGC5MT", 1], ["PCB5", 1], ["PCT5", 1], ["PGSB62", 3], ["PL71", 6]],
  },
  {
    kind: "stage-o",
    name: "Planetary stage, outer core",
    blurb: "The same 5:1 stage with the outer-window core.",
    place: "any",
    height: 25,
    down: stageFace("stage-bottom", "PGC5OT"),
    up: stageFace("stage-top", "PGC5OT"),
    parts: [["PGC5OT", 1], ["PCB5", 1], ["PCT5", 1], ["PGSB62", 3], ["PL71", 6]],
  },
  {
    kind: "crank",
    name: "Crank",
    blurb: "Crank plate, crank shaft and handle. Goes on either end.",
    place: "end",
    height: 19.3,
    down: crankFace,
    up: crankFace,
    parts: [["CP", 1], ["CS5", 1], ["CSS", 1], ["CH2", 1], ["H", 1]],
  },
  {
    kind: "fan",
    name: "Fan",
    blurb: "Fan cage, funnel and prop. Goes on top, held by a gearbox cover.",
    place: "top",
    height: 55,
    down: { mounts: [["cover-edge8", "both", "FC"]], seat: "fan" },
    parts: [["FP5CC", 1], ["FC", 1], ["FF", 1], ["RB-2", 1]],
  },
  {
    kind: "open",
    name: "Free shaft end",
    blurb: "A shaft sticking out, to drive your own project.",
    place: "end",
    height: 0,
    down: { mounts: [], seat: "open" },
    up: { mounts: [], seat: "open" },
    parts: [],
    free: true,
  },
];

export const block = (k: BlockKind) => BLOCKS.find((b) => b.kind === k)!;
export const isStage = (k: BlockKind) => k === "stage-m" || k === "stage-o";

/** Gearbox covers exist for 1 to 3 stages; they add a cover edge to the stack ends. */
export function coverFor(stages: number): [string, number] | null {
  if (stages === 1) return ["GC1", 1];
  if (stages === 2) return ["GC2", 1];
  if (stages === 3) return ["GC3", 2];
  return null;
}

function sidesMate(a: Side, b: Side, symmetric?: boolean) {
  return a === "both" || b === "both" || a !== b || !!symmetric;
}

export interface JointShaft {
  rule: JointRule;
  key: string;
  /** seat depths at each end (protrude ends: 0) */
  lowerSeat: number;
  upperSeat: number;
  /** gap (or how far a free end sticks out) */
  gap: number;
  length: number;
}

export interface Connection {
  ok: boolean;
  reason?: string;
  mount?: string;
  shaft?: JointShaft;
}

/**
 * Can `upper` sit directly on top of `lower`? `covered` says whether a gearbox
 * cover wraps the stages (it carries the cover edge that a fan cage needs).
 */
export function connect(
  data: AssemblyData,
  lower: BlockKind,
  upper: BlockKind,
  opts: { covered: boolean; gap?: number },
): Connection {
  const L = block(lower), U = block(upper);
  const lf = L.up, uf = U.down;
  if (!lf) return { ok: false, reason: `Nothing can go above the ${L.name.toLowerCase()}.` };
  if (!uf) return { ok: false, reason: `The ${U.name.toLowerCase()} can't go above anything.` };
  if (L.free && U.free) return { ok: false, reason: "Two free ends don't make a build." };

  // structural mount
  let mount: string | undefined;
  if (L.free || U.free) mount = "your own frame";
  else {
    const withCover = (k: BlockKind, f: Face): Face["mounts"] =>
      opts.covered && isStage(k) ? [...f.mounts, ["cover-edge8", "both", "gearbox cover"]] : f.mounts;
    const lm = withCover(lower, lf), um = withCover(upper, uf);
    for (const [li, ls] of lm) {
      const hit = um.find(([ui, us]) => ui === li && sidesMate(ls, us, data.interfaces[li]?.symmetric));
      if (hit) {
        mount = data.interfaces[li]?.name ?? li;
        break;
      }
    }
    if (!mount) {
      const names = (m: Face["mounts"]) => [...new Set(m.map(([i]) => data.interfaces[i]?.name ?? i))].join(", ");
      const needsCover = um.some(([i]) => i === "cover-edge8") && isStage(lower) && !opts.covered;
      return {
        ok: false,
        reason: needsCover
          ? `The ${U.name.toLowerCase()} mounts on the edge of a gearbox cover, so it needs one around the stages (covers come for 1 to 3 stages).`
          : `No matching interface: the ${L.name.toLowerCase()} offers ${names(lm) || "nothing"}, the ${U.name.toLowerCase()} needs ${names(um) || "nothing"}.`,
      };
    }
  }

  // shaft that fills the joint
  const key = `${lf.seat}>${uf.seat}`;
  const rule = data.joints[key];
  if (!rule || typeof rule !== "object")
    return { ok: false, reason: `They fit together, but there is no tested shaft for a ${data.seats[lf.seat]?.name} to ${data.seats[uf.seat]?.name} joint yet.` };
  const depth = (seat: string, end: JointRule["lower"]) =>
    end === "protrude" ? 0 : (data.seats[seat]?.[end] ?? 0);
  const lowerSeat = depth(lf.seat, rule.lower), upperSeat = depth(uf.seat, rule.upper);
  const free = rule.lower === "protrude" || rule.upper === "protrude";
  const gap = opts.gap ?? (free ? rule.protrudeDefault ?? 10 : 0);
  return {
    ok: true,
    mount,
    shaft: { rule, key, lowerSeat, upperSeat, gap, length: Math.round((lowerSeat + gap + upperSeat) * 100) / 100 },
  };
}

/** Can `k` go at index `at` of a stack (0 = bottom, length = top)? */
export function canPlace(
  data: AssemblyData,
  stack: BlockKind[],
  k: BlockKind,
  where: "top" | "bottom",
  covered: (stack: BlockKind[]) => boolean,
): Connection {
  const b = block(k);
  if (stack.length === 0) {
    if (b.place === "top") return { ok: false, reason: `The ${b.name.toLowerCase()} goes on top of a stage.` };
    return { ok: true };
  }
  const next = where === "top" ? [...stack, k] : [k, ...stack];
  // ends: an end block can't be inside the stack
  for (let i = 1; i < next.length - 1; i++) {
    const p = block(next[i]).place;
    if (p !== "any") return { ok: false, reason: `The ${block(next[i]).name.toLowerCase()} can only go on an end.` };
  }
  if (where === "bottom" && b.place === "top") return { ok: false, reason: `The ${b.name.toLowerCase()} only goes on top.` };
  const pair: [BlockKind, BlockKind] = where === "top" ? [stack[stack.length - 1], k] : [k, stack[0]];
  return connect(data, pair[0], pair[1], { covered: covered(next) });
}

/** Which part picture stands for each block in the build tool. */
export const BLOCK_PICTURE: Record<BlockKind, string> = {
  "stage-m": "PGC5MT",
  "stage-o": "PGC5OT",
  crank: "H",
  fan: "FP5CC",
  open: "DS5O",
};

/**
 * Can block `k` go in at position `at` (0 = bottom, stack.length = top)?
 * Checks the end rules for the whole new stack and the two joints the new
 * block makes with its neighbours.
 */
export function canInsert(
  data: AssemblyData,
  stack: BlockKind[],
  k: BlockKind,
  at: number,
  covered: (stack: BlockKind[]) => boolean,
): Connection {
  const b = block(k);
  const next = [...stack.slice(0, at), k, ...stack.slice(at)];
  if (next.length === 1) {
    if (b.place === "top") return { ok: false, reason: `The ${b.name.toLowerCase()} goes on top of a stage.` };
    return { ok: true };
  }
  for (let i = 0; i < next.length; i++) {
    const d = block(next[i]);
    const inside = i > 0 && i < next.length - 1;
    if (inside && d.place !== "any") return { ok: false, reason: `The ${d.name.toLowerCase()} can only go on an end.` };
    if (d.place === "top" && i !== next.length - 1) return { ok: false, reason: `The ${d.name.toLowerCase()} only goes on top.` };
  }
  const cov = covered(next);
  if (at > 0) {
    const c = connect(data, next[at - 1], k, { covered: cov });
    if (!c.ok) return c;
  }
  if (at < next.length - 1) {
    const c = connect(data, k, next[at + 1], { covered: cov });
    if (!c.ok) return c;
  }
  return { ok: true };
}
