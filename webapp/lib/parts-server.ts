// Build-time access to the parts catalog (parts.csv, synced from the repo
// root). Server-only: uses fs, so import it from server components and pass
// the result into client components as props.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseCsv } from "./csv";

export interface PartInfo {
  name: string;
  notes: string;
}

let cache: Record<string, PartInfo> | null = null;

export function partsCatalog(): Record<string, PartInfo> {
  if (cache) return cache;
  const raw = readFileSync(join(process.cwd(), "data", "parts.csv"), "utf-8");
  const rows = parseCsv(raw);
  const header = rows[0];
  const iId = header.indexOf("ID");
  const iName = header.indexOf("Name");
  const iNotes = header.indexOf("Printing Notes");
  const out: Record<string, PartInfo> = {};
  for (const r of rows.slice(1)) {
    const id = (r[iId] ?? "").trim();
    if (!id) continue;
    out[id] = {
      name: (r[iName] ?? "").trim(),
      notes: (r[iNotes] ?? "").trim(),
    };
  }
  cache = out;
  return out;
}
