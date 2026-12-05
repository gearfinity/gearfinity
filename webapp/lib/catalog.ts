// Public parts catalogue: every row of parts.csv with its notes, its part file,
// the family it belongs to, the interfaces it carries and the modules that use
// it. Server-only (reads data/ and public/catalog/ at build time).
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { config, slotRows } from "./config";
import { parseCsv } from "./csv";

export interface InterfaceDef {
  name: string;
  summary: string;
  male: string;
  female: string;
  symmetric?: boolean;
  source: string;
  verified: boolean;
  dims?: Record<string, unknown>;
}

export interface InterfacesFile {
  interfaces: Record<string, InterfaceDef>;
  parts: Record<string, [string, "male" | "female" | "both"][]>;
}

export interface CatalogPart {
  id: string;
  alias: string;
  rev: string;
  name: string;
  description: string;
  notes: string[];
  family: string;
  group: string;
  file: string | null; // URL under /catalog/parts
  fileBytes: number;
  interfaces: { id: string; side: string; name: string }[];
  usedIn: { module: string; moduleName: string; variant: string; qty: string }[];
}

// Family codes from NAMING.md, longest first so CSP wins over CS.
const FAMILIES: [string, string, string][] = [
  ["PGSB", "Planet Gear Sleeve Bearing", "Planetary stage"],
  ["HPB", "Handle Plate Bracket", "Crank and handle"],
  ["PGC", "Planetary Gear Core", "Planetary stage"],
  ["PCB", "Planet Carrier Bottom", "Planetary stage"],
  ["PCT", "Planet Carrier Top", "Planetary stage"],
  ["PCP", "Port Crank Plate", "Omnibox and bevel"],
  ["PSC", "Planetary Stage Cover", "Planetary stage"],
  ["CHG", "Crank Handle Grip", "Crank and handle"],
  ["CSP", "Crank Spindle", "Crank and handle"],
  ["CSS", "Crank Shaft Sleeve", "Crank and handle"],
  ["BDS", "Bevel Drive Shaft", "Shafts"],
  ["BGS", "Bevel Gear Sleeve", "Omnibox and bevel"],
  ["BSP", "Bevel Spacer", "Omnibox and bevel"],
  ["BSS", "Bevel Stage Spacer", "Omnibox and bevel"],
  ["BCC", "Bevel Cube Cap", "Omnibox and bevel"],
  ["BCF", "Bevel Cube Frame", "Omnibox and bevel"],
  ["RB", "Roller Bearing", "Fan"],
  ["CA", "Crank Arm", "Crank and handle"],
  ["CH", "Crank Handle", "Crank and handle"],
  ["CP", "Crank Plate", "Crank and handle"],
  ["CS", "Crank Shaft", "Shafts"],
  ["DS", "Drive Shaft", "Shafts"],
  ["FC", "Fan Cage", "Fan"],
  ["FF", "Fan Funnel", "Fan"],
  ["FP", "Fan Prop", "Fan"],
  ["GC", "Gearbox Cover", "Covers"],
  ["HP", "Handle Plate", "Crank and handle"],
  ["HG", "Grip Handle", "Crank and handle"],
  ["BG", "Bevel Gear", "Omnibox and bevel"],
  ["PS", "Short Pin", "Pins and tools"],
  ["PL", "Long Pin", "Pins and tools"],
  ["PT", "Pin Tool", "Pins and tools"],
  ["H", "Handle", "Crank and handle"],
];

export const GROUP_ORDER = [
  "Planetary stage",
  "Shafts",
  "Crank and handle",
  "Covers",
  "Fan",
  "Omnibox and bevel",
  "Pins and tools",
  "Other",
];

function family(id: string): [string, string] {
  for (const [code, name, group] of FAMILIES) if (id.startsWith(code)) return [name, group];
  return ["Other", "Other"];
}

let ifaceCache: InterfacesFile | null = null;
export function interfacesFile(): InterfacesFile {
  if (ifaceCache) return ifaceCache;
  const p = join(process.cwd(), "data", "interfaces.json");
  ifaceCache = existsSync(p)
    ? (JSON.parse(readFileSync(p, "utf-8")) as InterfacesFile)
    : { interfaces: {}, parts: {} };
  return ifaceCache;
}

function partFiles(): Map<string, { file: string; bytes: number }> {
  const dir = join(process.cwd(), "public", "catalog", "parts");
  const out = new Map<string, { file: string; bytes: number }>();
  if (!existsSync(dir)) return out;
  // "<ID>_<name>.stl": the ID is everything before the first underscore.
  // Prefer the shortest name when one ID has several files (PS56_pin vs PS56_pin_6).
  for (const f of readdirSync(dir).sort((a, b) => a.length - b.length)) {
    if (!f.endsWith(".stl")) continue;
    const id = f.split("_")[0];
    if (!out.has(id)) out.set(id, { file: `/catalog/parts/${f}`, bytes: statSync(join(dir, f)).size });
  }
  return out;
}

function usage(): Map<string, CatalogPart["usedIn"]> {
  const out = new Map<string, CatalogPart["usedIn"]>();
  const add = (pid: string, u: CatalogPart["usedIn"][number]) => {
    const l = out.get(pid) ?? [];
    l.push(u);
    out.set(pid, l);
  };
  for (const [mid, mod] of Object.entries(config.modules)) {
    if (mid === "omnibox") continue; // the preview is not published yet
    for (const vname of Object.keys(mod.variants)) {
      for (const row of slotRows(mid, vname)) {
        const pid = row.slot.recommended;
        if (pid.includes("{")) continue;
        add(pid, { module: mid, moduleName: mod.name, variant: vname, qty: String(row.qty) });
      }
    }
  }
  return out;
}

let cache: CatalogPart[] | null = null;
export function catalog(): CatalogPart[] {
  if (cache) return cache;
  const raw = readFileSync(join(process.cwd(), "data", "parts.csv"), "utf-8");
  const rows = parseCsv(raw);
  const h = rows[0];
  const col = (n: string) => h.indexOf(n);
  const files = partFiles();
  const iface = interfacesFile();
  const used = usage();
  const out: CatalogPart[] = [];
  for (const r of rows.slice(1)) {
    const id = (r[col("ID")] ?? "").trim();
    if (!id) continue;
    const [fam, group] = family(id);
    const f = files.get(id);
    out.push({
      id,
      alias: (r[col("alias")] ?? "").trim(),
      rev: (r[col("rev")] ?? "").trim(),
      name: (r[col("Name")] ?? "").trim(),
      description: (r[col("Description")] ?? "").trim(),
      notes: (r[col("Printing Notes")] ?? "")
        .split(/\r?\n/)
        .map((l) => l.replace(/^\s*-\s*/, "").trim())
        .filter(Boolean),
      family: fam,
      group,
      file: f?.file ?? null,
      fileBytes: f?.bytes ?? 0,
      interfaces: (iface.parts[id] ?? []).map(([iid, side]) => ({
        id: iid,
        side,
        name: iface.interfaces[iid]?.name ?? iid,
      })),
      usedIn: used.get(id) ?? [],
    });
  }
  cache = out;
  return out;
}

export function catalogPart(id: string): CatalogPart | undefined {
  return catalog().find((p) => p.id === id);
}
