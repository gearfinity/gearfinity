import type { Metadata } from "next";
import BuildTool, { type PartInfo } from "@/components/BuildTool";
import { catalog, interfacesFile } from "@/lib/catalog";
import type { AssemblyData } from "@/lib/assemble";

export const metadata: Metadata = {
  title: "Build tool",
  description: "Combine Gearfinity stages, cranks and fans. Parts join only on matching interfaces, and every shaft is made to the right length.",
};

export default function AssemblePage() {
  const f = interfacesFile() as unknown as AssemblyData & { parts: Record<string, [string, string][]> };
  const parts: Record<string, PartInfo> = {};
  for (const p of catalog()) parts[p.id] = { name: p.name, file: p.file };
  const data: AssemblyData = { interfaces: f.interfaces, seats: f.seats, joints: f.joints };
  const ifaces = Object.entries(f.interfaces);
  const usedBy = (id: string) => Object.entries(f.parts).filter(([, l]) => l.some(([i]) => i === id)).map(([p]) => p);
  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-6 py-10">
      <h1 className="text-3xl font-medium tracking-tight text-white">Build tool</h1>
      <p className="mt-3 max-w-3xl text-white/55">
        Drag stages, cranks and fans into the build. While you drag, every spot shows whether the block fits there,
        and why not when it doesn&apos;t. Each joint gets a drive shaft cut to the right length; change a gap and the
        shaft follows.
      </p>
      <div className="mt-8">
        <BuildTool data={data} parts={parts} />
      </div>

      <section className="mt-16" data-testid="interfaces-table">
        <h2 className="text-xl font-medium text-white">Gearfinity interfaces</h2>
        <p className="mt-2 max-w-3xl text-sm text-white/55">
          Every way two Gearfinity parts connect. The build tool uses this list, and so does each part page. The whole
          file is open: <a className="text-[#9aa8ff]" href="/interfaces.json">interfaces.json</a>.
        </p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-white/40">
              <tr>
                <th className="py-2 pr-4">Interface</th>
                <th className="py-2 pr-4">One side</th>
                <th className="py-2 pr-4">Other side</th>
                <th className="py-2">Parts</th>
              </tr>
            </thead>
            <tbody className="text-white/70">
              {ifaces.map(([id, i]) => (
                <tr key={id} className="border-t border-white/10 align-top">
                  <td className="py-2 pr-4 text-white">
                    {i.name}
                    {!(i as { verified?: boolean }).verified && <span className="ml-1 text-xs text-white/40">(to be checked)</span>}
                  </td>
                  <td className="py-2 pr-4">{(i as unknown as { male: string }).male}</td>
                  <td className="py-2 pr-4">{(i as unknown as { female: string }).female}</td>
                  <td className="py-2 font-mono text-xs text-white/50">{usedBy(id).join(" ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
