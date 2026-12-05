"use client";
// Build tool: stack blocks along a shaft axis. Blocks join only on matching
// interfaces; every joint between two shaft sockets gets a drive shaft of the
// right length, made by the shaft builder's generator.
import Link from "next/link";
import { useMemo, useState } from "react";
import {
  BLOCKS,
  block,
  canPlace,
  connect,
  coverFor,
  isStage,
  type AssemblyData,
  type BlockKind,
  type Connection,
} from "@/lib/assemble";
import { lengthLimits, SHAFT_TEMPLATES, shaftFileName, stretchShaft } from "@/lib/shaft";
import { downloadBlob, readStl, writeStl } from "@/lib/stl";
import { makeZip } from "@/lib/zip";

export interface PartInfo {
  name: string;
  file: string | null;
}

const PRESETS: { name: string; stack: BlockKind[] }[] = [
  { name: "Crank Module, 2-stage", stack: ["crank", "stage-m", "stage-m", "crank"] },
  { name: "Crank Module, 3-stage", stack: ["crank", "stage-m", "stage-o", "stage-m", "crank"] },
  { name: "Fan Module, 1-stage", stack: ["crank", "stage-m", "fan"] },
  { name: "Planetary stage on its own", stack: ["open", "stage-m"] },
];

const r2 = (n: number) => Math.round(n * 100) / 100;

export default function BuildTool({ data, parts }: { data: AssemblyData; parts: Record<string, PartInfo> }) {
  const [stack, setStack] = useState<BlockKind[]>(PRESETS[0].stack);
  const [coverOn, setCoverOn] = useState(true);
  const [gaps, setGaps] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);

  const stages = stack.filter(isStage).length;
  const coveredFor = (s: BlockKind[]) => coverOn && !!coverFor(s.filter(isStage).length);
  const covered = coveredFor(stack);

  const joints = useMemo(
    () =>
      stack.slice(1).map((k, i) => {
        const id = `${i}:${stack[i]}>${k}`;
        const c = connect(data, stack[i], k, { covered, gap: gaps[id] });
        return { id, lower: stack[i], upper: k, c };
      }),
    [stack, gaps, covered, data],
  );

  const shaftOf = (c: Connection) => {
    if (!c.shaft) return null;
    const t = SHAFT_TEMPLATES.find((x) => x.kind === c.shaft!.rule.kind)!;
    const opt = t.options[0];
    const [min, max] = lengthLimits(t, opt);
    const length = r2(c.shaft.length);
    return { t, opt, length, min, max, fits: length >= min && length <= max, file: shaftFileName(t, opt, length) };
  };

  const add = (k: BlockKind, where: "top" | "bottom") => {
    setStack((s) => (where === "top" ? [...s, k] : [k, ...s]));
    setGaps({});
  };
  const remove = (i: number) => {
    setStack((s) => s.filter((_, j) => j !== i));
    setGaps({});
  };

  // parts list
  const list = useMemo(() => {
    const m = new Map<string, number>();
    const put = (id: string, q: number) => m.set(id, (m.get(id) ?? 0) + q);
    for (const k of stack) for (const [id, q] of block(k).parts) put(id, q);
    const cov = covered ? coverFor(stages) : null;
    if (cov && stack.some((k) => !block(k).free && !isStage(k))) put(cov[0], cov[1]);
    if (stack.includes("crank") && stages >= 1) put(`HP${Math.min(stages, 3)}`, 1);
    return [...m.entries()];
  }, [stack, covered, stages]);

  const allOk = joints.every((j) => j.c.ok && shaftOf(j.c)?.fits !== false);

  async function makeShaft(j: (typeof joints)[number]) {
    const s = shaftOf(j.c)!;
    const buf = await fetch(s.t.url).then((r) => r.arrayBuffer());
    const soup = stretchShaft(readStl(buf), s.t, s.opt, s.length);
    return { name: s.file, data: new Uint8Array(writeStl(soup, `Gearfinity ${s.t.baseId} custom ${s.length} mm`)) };
  }

  async function downloadAll() {
    setBusy(true);
    try {
      const files: { name: string; data: Uint8Array }[] = [];
      const lines = ["Gearfinity build", "", "Stack, bottom to top: " + stack.map((k) => block(k).name).join(" > "), "", "Parts:"];
      for (const [id, q] of list) {
        const p = parts[id];
        lines.push(`  ${q} x ${id} ${p?.name ?? ""}${p?.file ? "" : " (no file yet)"}`);
        if (p?.file) {
          const b = await fetch(p.file).then((r) => r.arrayBuffer());
          files.push({ name: `parts/${p.file.split("/").pop()}`, data: new Uint8Array(b) });
        }
      }
      lines.push("", "Drive shafts made for this build:");
      for (const [n, j] of joints.entries()) {
        if (!j.c.shaft) continue;
        const f = await makeShaft(j);
        const name = `joint${n + 1}_${f.name}`;
        files.push({ name: `shafts/${name}`, data: f.data });
        lines.push(`  1 x ${name}  (${block(j.lower).name} to ${block(j.upper).name})`);
      }
      lines.push("", "Print shafts at 100% infill. For pins and covers, see each module on the Plates page of the Gearfinity app.");
      files.unshift({ name: "README.txt", data: new TextEncoder().encode(lines.join("\n")) });
      downloadBlob(makeZip(files), "gearfinity-build.zip", "application/zip");
    } finally {
      setBusy(false);
    }
  }

  // diagram geometry (mm, bottom up)
  const layout = useMemo(() => {
    let z = 0;
    const blocks: { k: BlockKind; z0: number; z1: number }[] = [];
    const shafts: { z0: number; z1: number; label: string; ok: boolean }[] = [];
    stack.forEach((k, i) => {
      const b = block(k);
      if (i > 0) {
        const j = joints[i - 1];
        const sh = j.c.shaft;
        const free = sh && (sh.rule.lower === "protrude" || sh.rule.upper === "protrude");
        if (sh && !free) {
          shafts.push({ z0: z - sh.lowerSeat, z1: z + sh.gap + sh.upperSeat, label: `${r2(sh.length)} mm`, ok: j.c.ok });
          z += sh.gap;
        } else if (sh && free) {
          if (sh.rule.lower === "protrude") shafts.push({ z0: z, z1: z + sh.gap + sh.upperSeat, label: `${r2(sh.length)} mm`, ok: true });
          else shafts.push({ z0: z - sh.lowerSeat, z1: z + sh.gap, label: `${r2(sh.length)} mm`, ok: true });
          z += sh.gap;
        }
      }
      blocks.push({ k, z0: z, z1: z + b.height });
      z += b.height;
    });
    return { blocks, shafts, total: Math.max(z, 40) };
  }, [stack, joints]);

  const H = 460, PAD = 16;
  const sc = Math.min(3, (H - 2 * PAD) / layout.total);
  const y = (z: number) => H - PAD - z * sc;
  const color: Record<BlockKind, string> = {
    "stage-m": "#4659BD",
    "stage-o": "#3d4fa8",
    crank: "#8a8f9c",
    fan: "#6fb3a8",
    open: "transparent",
  };

  return (
    <div className="grid gap-8 lg:grid-cols-[300px_1fr_1fr]">
      {/* diagram */}
      <div className="self-start rounded-xl border border-white/10 bg-white/[0.03] p-3 lg:sticky lg:top-6">
        <svg viewBox={`0 0 280 ${H}`} className="w-full" data-testid="build-diagram">
          {layout.blocks.map((b, i) =>
            block(b.k).free ? null : (
              <g key={i}>
                <rect x={60} y={y(b.z1)} width={160} height={Math.max(2, (b.z1 - b.z0) * sc)} rx={4} fill={color[b.k]} opacity={0.85} />
                <text x={68} y={(y(b.z1) + y(b.z0)) / 2 + 4} fontSize="10" fill="#fff">
                  {block(b.k).name.replace(", outer core", " (outer)")}
                </text>
              </g>
            ),
          )}
          {layout.shafts.map((s, i) => (
            <g key={i}>
              <rect x={176} y={y(s.z1)} width={12} height={(s.z1 - s.z0) * sc} rx={2} fill={s.ok ? "#f2c94c" : "#eb5757"} />
              <text x={232} y={(y(s.z1) + y(s.z0)) / 2 + 4} fontSize="10" fill="#f2c94c">
                {s.label}
              </text>
            </g>
          ))}
        </svg>
        <p className="text-xs text-white/40">Bottom to top. Yellow bars are the drive shafts, drawn to scale.</p>
      </div>

      {/* stack + joints */}
      <div>
        <h2 className="text-sm font-medium uppercase tracking-wide text-white/40">Start from</h2>
        <div className="mt-2 flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button
              key={p.name}
              onClick={() => {
                setStack(p.stack);
                setGaps({});
              }}
              className="rounded-full border border-white/15 px-3 py-1 text-xs text-white/70 hover:text-white"
            >
              {p.name}
            </button>
          ))}
        </div>

        <h2 className="mt-6 text-sm font-medium uppercase tracking-wide text-white/40">Your build, top first</h2>
        <ol className="mt-2 grid gap-2" data-testid="build-stack">
          {[...stack.keys()].reverse().map((i) => {
            const j = i > 0 ? joints[i - 1] : null;
            const s = j ? shaftOf(j.c) : null;
            return (
              <li key={i}>
                <div className="flex items-center justify-between rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2">
                  <span className="text-sm text-white">{block(stack[i]).name}</span>
                  <button onClick={() => remove(i)} className="text-xs text-white/40 hover:text-white" aria-label={`Remove ${block(stack[i]).name}`}>
                    remove
                  </button>
                </div>
                {j && (
                  <div className="ml-4 border-l border-white/10 py-2 pl-4 text-xs" data-testid="joint">
                    {!j.c.ok ? (
                      <p className="text-[#eb5757]">{j.c.reason}</p>
                    ) : (
                      <>
                        <p className="text-white/60">
                          Joined on the <span className="text-white/85">{j.c.mount}</span>
                          {j.c.shaft && (
                            <>
                              {" "}with a{" "}
                              <span className="text-[#f2c94c]" data-testid="joint-shaft">
                                {r2(j.c.shaft.length)} mm {s?.t.title.toLowerCase()}
                              </span>{" "}
                              shaft (the official {j.c.shaft.rule.official} at no gap)
                            </>
                          )}
                          .
                        </p>
                        {j.c.shaft && s && (
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <label className="text-white/50">
                              {j.c.shaft.rule.lower === "protrude" || j.c.shaft.rule.upper === "protrude" ? "Sticks out" : "Gap"}
                            </label>
                            <input
                              type="number"
                              step="0.5"
                              min={0}
                              max={200}
                              value={j.c.shaft.gap}
                              data-testid="joint-gap"
                              onChange={(e) => setGaps((g) => ({ ...g, [j.id]: Math.max(0, parseFloat(e.target.value) || 0) }))}
                              className="w-20 rounded border border-white/15 bg-white/5 px-2 py-1 text-white"
                            />
                            <span className="text-white/50">mm</span>
                            {!s.fits && <span className="text-[#eb5757]">shaft must be {s.min} to {s.max} mm</span>}
                            <button
                              disabled={!s.fits}
                              onClick={async () => {
                                const f = await makeShaft(j);
                                downloadBlob(f.data, f.name, "model/stl");
                              }}
                              className="rounded-full bg-[#4659BD] px-3 py-1 text-white disabled:opacity-40"
                              data-testid="joint-download"
                            >
                              Download shaft
                            </button>
                            <Link className="text-[#9aa8ff]" href={`/shaft?kind=${s.t.kind}&length=${s.length}`}>
                              open in shaft builder
                            </Link>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
        <label className="mt-4 flex items-center gap-2 text-sm text-white/70">
          <input type="checkbox" checked={coverOn} onChange={(e) => setCoverOn(e.target.checked)} />
          Gearbox cover around the stages {stages > 3 && <span className="text-white/40">(covers exist for 1 to 3 stages)</span>}
        </label>
      </div>

      {/* palette + parts */}
      <div>
        <h2 className="text-sm font-medium uppercase tracking-wide text-white/40">Add a block</h2>
        <div className="mt-2 grid gap-2" data-testid="palette">
          {BLOCKS.map((b) => {
            const top = canPlace(data, stack, b.kind, "top", coveredFor);
            const bottom = canPlace(data, stack, b.kind, "bottom", coveredFor);
            return (
              <div key={b.kind} className="rounded-lg border border-white/10 p-3" data-testid={`palette-${b.kind}`}>
                <div className="text-sm text-white">{b.name}</div>
                <div className="text-xs text-white/45">{b.blurb}</div>
                <div className="mt-2 flex gap-2">
                  <button
                    disabled={!top.ok}
                    onClick={() => add(b.kind, "top")}
                    data-testid={`add-top-${b.kind}`}
                    className="rounded-full border border-white/20 px-3 py-1 text-xs text-white disabled:opacity-30"
                  >
                    Add on top
                  </button>
                  <button
                    disabled={!bottom.ok}
                    onClick={() => add(b.kind, "bottom")}
                    data-testid={`add-bottom-${b.kind}`}
                    className="rounded-full border border-white/20 px-3 py-1 text-xs text-white disabled:opacity-30"
                  >
                    Add at bottom
                  </button>
                </div>
                {!top.ok && top.reason && (
                  <p className="mt-1 text-[11px] text-white/40" data-testid={`why-top-${b.kind}`}>
                    On top: {top.reason}
                  </p>
                )}
              </div>
            );
          })}
        </div>

        <h2 className="mt-6 text-sm font-medium uppercase tracking-wide text-white/40">Parts for this build</h2>
        <ul className="mt-2 grid gap-1 text-sm" data-testid="build-parts">
          {list.map(([id, q]) => (
            <li key={id} className="flex justify-between gap-2">
              <Link href={`/parts/${id}`} className="text-[#9aa8ff]">
                {id} <span className="text-white/60">{parts[id]?.name}</span>
              </Link>
              <span className="text-white/60">× {q}</span>
            </li>
          ))}
          {joints.filter((j) => j.c.shaft).map((j) => (
            <li key={j.id} className="flex justify-between gap-2 text-[#f2c94c]">
              <span>{shaftOf(j.c)?.file}</span>
              <span>× 1</span>
            </li>
          ))}
        </ul>
        <button
          disabled={!allOk || busy || stack.length === 0}
          onClick={downloadAll}
          data-testid="build-download"
          className="mt-4 w-full rounded-full bg-[#4659BD] px-5 py-3 text-sm font-medium text-white disabled:opacity-40"
        >
          {busy ? "Making the zip..." : "Download the build (.zip)"}
        </button>
      </div>
    </div>
  );
}
