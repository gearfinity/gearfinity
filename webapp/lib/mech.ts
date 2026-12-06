// How each part moves, for running a build: the shape of data/mech.json, written by
// scripts/connectors/mech.py from the part meshes, connectors.json and the hand file
// mechanics.json. Pure types (no `three`), so Node and the browser can both read them.
// Positions and directions are in the part's own (STL) frame, mm.

/** A rigid body of a part. `start`/`count` are its triangle range in the part's display mesh
 *  (the build mesh when there is one). The cage of a printed core is virtual: it has no
 *  triangles of its own, the planets turn about it. */
export interface MechBody {
  id: string;
  role: "main" | "sun" | "planet" | "cage";
  /** held by the frame (carries a pin-short pattern) */
  frame: boolean;
  start: number;
  count: number;
  virtual?: true;
}

/** A revolute joint of a body on its parent body, inside one part. */
export interface MechJoint {
  body: string;
  parent: string;
  origin: number[];
  dir: number[];
  /** turns freely but is not driven or reported (a crank grip) */
  passive?: true;
}

/** Two gears of one part in mesh. `pitch` is the pitch point and `tangent` the direction both
 *  gears share there; `m` is the module (mm). */
export interface MechMesh {
  a: string;
  b: string;
  za: number;
  zb: number;
  internal?: true;
  m: number;
  pitch: number[];
  tangent: number[];
}

/** A bore that locks what sits in it (a journal) to `body`. `half` is half its length. */
export interface MechSeat {
  body: string;
  origin: number[];
  dir: number[];
  r: number;
  half: number;
}

/** Something round that sits in a seat: a long pin, a planet sleeve. */
export interface MechJournal {
  origin: number[];
  dir: number[];
  r: number;
  half: number;
}

/** A gear that meshes with a gear of another part (a bevel gear). `apex` is its pitch-cone apex and
 *  `dir` points from the apex into the gear; `cone` is the pitch-cone half-angle (radians) and `m`
 *  the module at the outer end (mm). Two such gears mesh when their apexes meet and the angle
 *  between their `dir`s is the sum of their cone angles. */
export interface MechGear {
  body: string;
  kind: "bevel";
  z: number;
  m: number;
  apex: number[];
  dir: number[];
  cone: number;
}

export interface MechPart {
  bodies: MechBody[];
  /** connector id -> body id */
  conn: Record<string, string>;
  joints: MechJoint[];
  meshes: MechMesh[];
  seats: MechSeat[];
  journals: MechJournal[];
  /** gears that mesh across parts (bevel gears); absent on parts without one */
  gears?: MechGear[];
  /** a part a person turns by hand */
  input?: "crank";
  /** a part whose turning direction matters: `sense` is the way it should turn (part frame) */
  output?: "fan";
  sense?: number[];
}

export interface MechFile {
  version: number;
  parts: Record<string, MechPart>;
}

/** The single-body model of a part mech.json does not know (a custom part, stale data). */
export function defaultMech(connectors: { id: string; type: string }[], triangles = 0): MechPart {
  return {
    bodies: [{ id: "main", role: "main", frame: connectors.some((c) => c.type === "pin-short-pattern"), start: 0, count: triangles }],
    conn: Object.fromEntries(connectors.map((c) => [c.id, "main"])),
    joints: [],
    meshes: [],
    seats: [],
    journals: [],
  };
}
