import "server-only";
// What the build tool needs from data/, for server code that runs at request time (the build
// routes and, from item 12, the /b/[shareId] share page). A copy of the loader in
// app/assemble/page.tsx: that page is not edited while Phase 2-3 work is in flight there.
// TODO(phase 4 item 11/12): make app/assemble/page.tsx call loadBuilderProps() and delete its copy.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { LibEntry, TrayPart } from "@/components/Builder3D";
import type { ConnectorDef, ConnectorType } from "@/lib/build3d";
import { catalog, GROUP_ORDER } from "@/lib/catalog";
import { partColor, renderHex } from "@/lib/config";
import { parseCsv } from "@/lib/csv";

interface ConnectorsFile {
  version?: number;
  types: Record<string, ConnectorType>;
  parts: Record<string, { id: string; file: string; bbox: number[][]; connectors: ConnectorDef[] }>;
}
interface LibraryFile {
  assemblies: LibEntry[];
}

function load<T>(name: string): T {
  return JSON.parse(readFileSync(join(process.cwd(), "data", name), "utf-8")) as T;
}

const round = (a: number[]) => a.map((n) => Math.round(n * 1000) / 1000);

export interface BuilderProps {
  parts: Record<string, TrayPart>;
  types: Record<string, ConnectorType>;
  library: LibEntry[];
  groups: string[];
  catalog?: string;
}

let propsCache: BuilderProps | null = null;
/** The props Builder3D takes: parts, connector types, library, tray groups, catalogue stamp. */
export function loadBuilderProps(): BuilderProps {
  if (propsCache) return propsCache;
  const cf = load<ConnectorsFile>("connectors.json");
  const library: LibEntry[] = load<LibraryFile>("assemblies.json").assemblies.map((e) => ({ id: e.id, tier: e.tier, doc: e.doc }));
  const parts: Record<string, TrayPart> = {};
  const add = (id: string, name: string, group: string, file: string | null) => {
    const found = cf.parts[id];
    parts[id] = {
      id,
      name,
      group,
      file: file ?? found?.file ?? null,
      color: renderHex(partColor(id) ?? "grey"),
      bbox: found?.bbox ?? [[0, 0, 0], [0, 0, 0]],
      connectors: (found?.connectors ?? []).map((c) => ({
        id: c.id,
        type: c.type,
        gender: c.gender,
        stop: c.stop,
        pos: round(c.pos),
        axis: round(c.axis),
        clock: round(c.clock),
        steps: c.steps,
        points: c.points?.map(round),
        members: c.members,
        length: c.length,
        free: c.free,
      })),
    };
  };
  for (const p of catalog()) add(p.id, p.name, p.group, p.file);
  for (const id of Object.keys(cf.parts)) if (!parts[id]) add(id, id, "Other", cf.parts[id].file);
  const used = new Set(Object.values(parts).filter((p) => p.file).map((p) => p.group));
  const groups = GROUP_ORDER.filter((g) => used.has(g));
  propsCache = { parts, types: cf.types, library, groups, catalog: cf.version ? `connectors-v${cf.version}` : undefined };
  return propsCache;
}

let known: Set<string> | null = null;
/** Every part id a saved document may name: the catalogue (parts.csv) plus every part file the
 *  connector data knows. Memoised per server instance. Reads only data/parts.csv and
 *  data/connectors.json (both traced for /api/** in next.config.ts). */
export function knownPartIds(): Set<string> {
  if (known) return known;
  const out = new Set<string>();
  const rows = parseCsv(readFileSync(join(process.cwd(), "data", "parts.csv"), "utf-8"));
  const iId = rows[0].indexOf("ID");
  for (const r of rows.slice(1)) {
    const id = (r[iId] ?? "").trim();
    if (id) out.add(id);
  }
  for (const id of Object.keys(load<ConnectorsFile>("connectors.json").parts)) out.add(id);
  known = out;
  return out;
}
