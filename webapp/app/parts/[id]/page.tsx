import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import MeshViewer from "@/components/viewer/MeshViewer";
import { catalog, catalogPart, interfacesFile } from "@/lib/catalog";
import { colorHex, partColor, renderHex } from "@/lib/config";

export function generateStaticParams() {
  return catalog().map((p) => ({ id: p.id }));
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const p = catalogPart(decodeURIComponent(id));
  return p
    ? { title: `${p.id} ${p.name}`, description: p.description || `${p.name}, a Gearfinity part.` }
    : { title: "Part" };
}

function kb(n: number) {
  return n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`;
}

export default async function PartPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const p = catalogPart(decodeURIComponent(id));
  if (!p) notFound();
  const ifaces = interfacesFile().interfaces;
  const colour = partColor(p.id);
  const all = catalog();
  // parts that mate with this one: share an interface on the opposite side
  const mates = all.filter(
    (o) =>
      o.id !== p.id &&
      o.interfaces.some((oi) =>
        p.interfaces.some(
          (pi) =>
            pi.id === oi.id &&
            (pi.side === "both" || oi.side === "both" || pi.side !== oi.side || !!ifaces[pi.id]?.symmetric),
        ),
      ),
  );
  const modules = new Map<string, { name: string; variants: string[] }>();
  for (const u of p.usedIn) {
    const m = modules.get(u.module) ?? { name: u.moduleName, variants: [] };
    m.variants.push(`${u.variant} (${u.qty})`);
    modules.set(u.module, m);
  }
  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-10">
      <Link href="/parts" className="text-sm text-white/50 hover:text-white">
        ← All parts
      </Link>
      <div className="mt-4 grid gap-8 lg:grid-cols-[3fr_2fr]">
        <div>
          {p.file ? (
            <MeshViewer url={p.file} color={colour ? renderHex(colour) : "#7f8cff"} className="h-[420px] w-full" />
          ) : (
            <div className="flex h-[420px] items-center justify-center rounded-xl bg-[#15171c] text-white/40">
              No part file published yet
            </div>
          )}
          <p className="mt-2 text-xs text-white/35">Drag to turn, scroll to zoom.</p>
        </div>
        <div>
          <div className="font-mono text-sm text-[#9aa8ff]">
            {p.id}
            {p.alias ? <span className="ml-2 text-white/35">formerly {p.alias}</span> : null}
          </div>
          <h1 className="mt-1 text-3xl font-medium tracking-tight text-white">{p.name}</h1>
          <p className="mt-3 text-white/60">{p.description}</p>
          <div className="mt-3 flex flex-wrap gap-2 text-xs text-white/50">
            <span className="rounded bg-white/5 px-2 py-1">{p.family}</span>
            {p.rev && <span className="rounded bg-white/5 px-2 py-1">revision {p.rev}</span>}
            {colour && (
              <span className="flex items-center gap-1 rounded bg-white/5 px-2 py-1">
                <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: colorHex(colour) }} />
                printed in {colour}
              </span>
            )}
          </div>
          {p.file && (
            <a
              href={p.file}
              download
              data-testid="download"
              className="mt-6 inline-flex items-center gap-2 rounded-full bg-[#4659BD] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#5a6fd6]"
            >
              Download STL ({kb(p.fileBytes)})
            </a>
          )}
          {p.notes.length > 0 && (
            <section className="mt-8">
              <h2 className="text-sm font-medium uppercase tracking-wide text-white/40">Printing notes</h2>
              <ul className="mt-2 space-y-1 text-sm text-white/75" data-testid="notes">
                {p.notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            </section>
          )}
          {p.interfaces.length > 0 && (
            <section className="mt-8">
              <h2 className="text-sm font-medium uppercase tracking-wide text-white/40">Connects through</h2>
              <ul className="mt-2 space-y-2 text-sm" data-testid="interfaces">
                {p.interfaces.map((i) => {
                  const d = ifaces[i.id];
                  const side = i.side === "both" ? "" : i.side === "male" ? d?.male : d?.female;
                  return (
                    <li key={i.id} className="text-white/75">
                      <span className="text-white">{i.name}</span>
                      {side ? <span className="text-white/45">, {side}</span> : null}
                      {d && !d.verified ? <span className="ml-1 text-[10px] text-amber-300/70">(to be checked)</span> : null}
                      {d && <div className="text-xs text-white/40">{d.summary}</div>}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          {mates.length > 0 && (
            <section className="mt-8">
              <h2 className="text-sm font-medium uppercase tracking-wide text-white/40">Fits with</h2>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {mates.map((m) => (
                  <Link
                    key={m.id}
                    href={`/parts/${encodeURIComponent(m.id)}`}
                    title={m.name}
                    className="rounded bg-white/5 px-2 py-1 font-mono text-xs text-[#9aa8ff] hover:bg-white/10"
                  >
                    {m.id}
                  </Link>
                ))}
              </div>
            </section>
          )}
          {modules.size > 0 && (
            <section className="mt-8">
              <h2 className="text-sm font-medium uppercase tracking-wide text-white/40">Used in</h2>
              <ul className="mt-2 space-y-1 text-sm text-white/70">
                {[...modules.entries()].map(([mid, m]) => (
                  <li key={mid}>
                    <Link href={`/build/${mid}`} className="text-[#9aa8ff] hover:underline">
                      {m.name}
                    </Link>{" "}
                    <span className="text-white/45">{m.variants.join(", ")}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {p.id.startsWith("DS") && (
            <p className="mt-8 text-sm text-white/55">
              Need a different length? <Link href="/shaft" className="text-[#9aa8ff] hover:underline">Make a custom drive shaft</Link>.
            </p>
          )}
        </div>
      </div>
    </main>
  );
}
