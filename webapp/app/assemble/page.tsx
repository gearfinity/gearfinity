import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Metadata } from "next";
import Builder3D, { type LibEntry, type TrayPart } from "@/components/Builder3D";
import type { ConnectorDef, ConnectorType } from "@/lib/build3d";
import { catalog, GROUP_ORDER } from "@/lib/catalog";
import { partColor, renderHex } from "@/lib/config";

export const metadata: Metadata = {
  title: "Build tool",
  description:
    "Build anything from Gearfinity parts in 3D. Pick a part, see every place it connects, and snap it on. Parts that run into each other turn red.",
};

interface ConnectorsFile {
  version?: number;
  types: Record<string, ConnectorType>;
  parts: Record<string, { id: string; file: string; bbox: number[][]; connectors: ConnectorDef[] }>;
  report: { counts: Record<string, number>; doubtful: { part: string }[]; noConnectors: string[] };
}
interface LibraryFile {
  assemblies: LibEntry[];
}
interface ModulesFile {
  validation: { maleMated: number; maleTotal: number; patternsMated: number; patternsTotal: number };
}

function load<T>(name: string): T {
  return JSON.parse(readFileSync(join(process.cwd(), "data", name), "utf-8")) as T;
}

const round = (a: number[]) => a.map((n) => Math.round(n * 1000) / 1000);

export default function AssemblePage() {
  const cf = load<ConnectorsFile>("connectors.json");
  const mf = load<ModulesFile>("build-modules.json");
  // the library: only what the browser needs from each entry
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
      // only what the browser needs: how each connector was found stays in the data file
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
  // a part file dropped in the folder but not yet in the catalogue still shows up
  for (const id of Object.keys(cf.parts)) if (!parts[id]) add(id, id, "Other", cf.parts[id].file);

  const used = new Set(Object.values(parts).filter((p) => p.file).map((p) => p.group));
  const groups = GROUP_ORDER.filter((g) => used.has(g));
  const withConnectors = Object.values(cf.parts).filter((p) => p.connectors.length).length;
  const carriers = (type: string) =>
    Object.values(cf.parts)
      .filter((p) => p.connectors.some((c) => c.type === type))
      .map((p) => p.id)
      .sort();

  return (
    <main className="mx-auto w-full max-w-[1500px] flex-1 px-4 py-8 sm:px-6">
      <h1 className="text-3xl font-medium tracking-tight text-white">Build tool</h1>
      <p className="mt-3 max-w-3xl text-white/55">
        Build freely in 3D. Pick a part, a ready-made group or a whole Gearfinity module, and every free connector it fits lights up. Click one and
        the part snaps on. Parts that run into each other turn red.
      </p>
      <div className="mt-6">
        <Builder3D parts={parts} types={cf.types} library={library} groups={groups} catalog={cf.version ? `connectors-v${cf.version}` : undefined} />
      </div>

      <section className="mt-14" data-testid="connectors-table">
        <h2 className="text-xl font-medium text-white">How parts connect</h2>
        <p className="mt-2 max-w-3xl text-sm text-white/55">
          Connectors are read from the part files themselves: shaft and socket sections, pin sockets and their lip
          grooves, and the pin patterns on each face. {withConnectors} of {Object.keys(cf.parts).length} parts carry at
          least one. In the official assemblies {mf.validation.maleMated} of {mf.validation.maleTotal} shaft and pin
          ends land on a matching socket. The data is open:{" "}
          <a className="text-[#9aa8ff]" href="/connectors.json">
            connectors.json
          </a>
          .
        </p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-white/40">
              <tr>
                <th className="py-2 pr-4">Connector</th>
                <th className="py-2 pr-4">Found</th>
                <th className="py-2">Parts</th>
              </tr>
            </thead>
            <tbody className="text-white/70">
              {Object.entries(cf.types).map(([id, t]) => (
                <tr key={id} className="border-t border-white/10 align-top">
                  <td className="py-2 pr-4 text-white">{t.name}</td>
                  <td className="py-2 pr-4 whitespace-nowrap">
                    {Object.entries(cf.report.counts)
                      .filter(([k]) => k.startsWith(id + " "))
                      .map(([k, n]) => `${n} ${k.slice(id.length + 1).replace("neutral", "patterns")}`)
                      .join(", ")}
                  </td>
                  <td className="py-2 font-mono text-xs text-white/50">{carriers(id).join(" ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
