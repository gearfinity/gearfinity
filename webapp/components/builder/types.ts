// Shared types of the build tool component files.
import type { Candidate, ConnectorDef, PendingItem, Placed, WorldConn } from "@/lib/build3d";
import type { BuildDoc } from "@/lib/doc";
import type { TplNode } from "@/lib/tree";

/** One entry of the library (data/assemblies.json), or an assembly the user saved. */
export interface LibEntry {
  id: string;
  tier: "module" | "group" | "block" | "mine";
  doc: BuildDoc;
  /** a scene derived from the SolidWorks exports, not exported itself */
  derived?: boolean;
}

export interface TrayPart {
  id: string;
  name: string;
  group: string;
  file: string | null;
  /** the build mesh the builder shows and collides (print supports removed, data/bodies.json);
   *  null when that is the print file itself. Downloads always use `file`. */
  mesh?: string | null;
  color: string;
  /** part frame bounds [min, max], mm */
  bbox: number[][];
  connectors: ConnectorDef[];
}

export interface Pending {
  item: PendingItem;
  cands: Candidate[];
  /** parts taken out of the build while they are being moved */
  stash?: Placed[];
  sticky: boolean;
  /** library id of a ready-made group, kept on the tree assembly it becomes */
  src?: string;
  /** the assembly's inner tree, and the template number (DocPart.u) of each item part */
  tpl?: TplNode[];
  tplU?: number[];
  /** spots whose every placement would run into the build were taken out, once geometry loaded */
  vetted?: boolean;
}

export interface Adjust {
  target: WorldConn;
  cand: Candidate;
  item: PendingItem;
  which: number;
  rot: number;
  uids: number[];
}

export const btn = "rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/80 hover:border-white/40 hover:text-white disabled:opacity-40 disabled:hover:border-white/15";
export const btnMain = "rounded-lg bg-[#4659BD] px-3 py-1.5 text-sm font-medium text-white hover:bg-[#5568cf] disabled:opacity-40";

/** What the /b/ share page knows about the build it shows (design 10.1). */
export interface SharedInfo {
  shareId: string;
  name: string;
  description: string | null;
  author: string | null;
  partCount: number;
}
