// Shared types of the build tool component files.
import type { Candidate, ConnectorDef, PendingItem, Placed, WorldConn } from "@/lib/build3d";

export interface TrayPart {
  id: string;
  name: string;
  group: string;
  file: string | null;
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
