"use client";
// Build tool: drag blocks from the tray into the build, top to bottom. Blocks
// join only on matching interfaces (lib/assemble), every joint between two
// shaft sockets gets a drive shaft of the right length, made by the shaft
// builder's generator. Pointer events, so it works with a mouse and on touch.
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BLOCK_PICTURE,
  BLOCKS,
  block,
  canInsert,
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
  { name: "Empty", stack: [] },
];

const r2 = (n: number) => Math.round(n * 100) / 100;
const insertAt = <T,>(a: T[], i: number, v: T) => [...a.slice(0, i), v, ...a.slice(i)];

const TILE: Record<BlockKind, { bg: string; h: string }> = {
  "stage-m": { bg: "bg-[#4659BD]/80", h: "h-16" },
  "stage-o": { bg: "bg-[#3d4fa8]/80", h: "h-16" },
  crank: { bg: "bg-[#8a8f9c]/70", h: "h-14" },
  fan: { bg: "bg-[#4f9488]/75", h: "h-20" },
  open: { bg: "bg-transparent border border-dashed border-white/30", h: "h-11" },
};

interface Drag {
  kind: BlockKind;
  /** index in the stack it was picked up from; null = from the tray */
  from: number | null;
  x: number;
  y: number;
  sx: number;
  sy: number;
  moved: boolean;
  /** slot under the pointer (0 = bottom of the stack without the dragged block) */
  over: number | null;
  inBuild: boolean;
}

function Pic({ kind, className = "h-12 w-12" }: { kind: BlockKind; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/previews/parts/${BLOCK_PICTURE[kind]}.webp`}
      alt=""
      draggable={false}
      className={`${className} shrink-0 select-none object-contain`}
    />
  );
}

export default function BuildTool({ data, parts }: { data: AssemblyData; parts: Record<string, PartInfo> }) {
  const [stack, setStack] = useState<BlockKind[]>(PRESETS[0].stack);
  const [coverOn, setCoverOn] = useState(true);
  const [gaps, setGaps] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const dragRef = useRef<Drag | null>(null);
  useEffect(() => {
    dragRef.current = drag;
  }, [drag]);

  const stages = stack.filter(isStage).length;
  const coveredFor = useCallback((s: BlockKind[]) => coverOn && !!coverFor(s.filter(isStage).length), [coverOn]);
  const covered = coveredFor(stack);

  // while dragging a block that is already in the build, the build is shown without it
  const base = drag && drag.moved && drag.from !== null ? stack.filter((_, i) => i !== drag.from) : stack;

  const slots = useMemo(() => {
    if (!drag || !drag.moved) return null;
    return Array.from({ length: base.length + 1 }, (_, i) => canInsert(data, base, drag.kind, i, coveredFor));
    // base is derived from drag + stack
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag?.kind, drag?.from, drag?.moved, stack, data, coveredFor]);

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

  /** best place for a block added by a tap: on top if it fits, else the bottom, else anywhere */
  const bestSlot = (k: BlockKind): number | null => {
    const order = [stack.length, 0, ...Array.from({ length: stack.length }, (_, i) => i).reverse()];
    for (const i of order) if (canInsert(data, stack, k, i, coveredFor).ok) return i;
    return null;
  };

  const whyNowhere = (k: BlockKind) => {
    const c = canInsert(data, stack, k, stack.length, coveredFor);
    return c.reason ?? `The ${block(k).name.toLowerCase()} doesn't fit anywhere in this build.`;
  };

  // ---- pointer drag -------------------------------------------------------
  const start = (e: React.PointerEvent, kind: BlockKind, from: number | null) => {
    if (e.button !== 0) return;
    e.preventDefault();
    setNotice(null);
    setDrag({ kind, from, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false, over: null, inBuild: false });
  };

  useEffect(() => {
    if (!drag) return;
    const move = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const moved = d.moved || Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 6;
      const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const slotEl = el?.closest("[data-slot]") as HTMLElement | null;
      const inBuild = !!el?.closest("[data-build-area]");
      setDrag({ ...d, x: e.clientX, y: e.clientY, moved, over: slotEl ? Number(slotEl.dataset.slot) : null, inBuild });
    };
    const up = () => {
      const d = dragRef.current;
      setDrag(null);
      if (!d) return;
      const b = block(d.kind);
      if (!d.moved) {
        // a tap on a tray block adds it where it fits
        if (d.from === null) {
          const at = bestSlot(d.kind);
          if (at === null) setNotice(whyNowhere(d.kind));
          else {
            setStack((s) => insertAt(s, at, d.kind));
            setGaps({});
          }
        }
        return;
      }
      const bs = d.from !== null ? stack.filter((_, i) => i !== d.from) : stack;
      if (d.over !== null) {
        const c = canInsert(data, bs, d.kind, d.over, coveredFor);
        if (c.ok) {
          setStack(insertAt(bs, d.over, d.kind));
          setGaps({});
        } else setNotice(c.reason ?? `The ${b.name.toLowerCase()} doesn't fit there.`);
        return;
      }
      if (d.from !== null && !d.inBuild) {
        setStack(bs);
        setGaps({});
        setNotice(`Removed the ${b.name.toLowerCase()}.`);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    // re-bind only when a drag starts or ends
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag === null]);

  const remove = (i: number) => {
    setStack((s) => s.filter((_, j) => j !== i));
    setGaps({});
  };

  // ---- parts list + download ----------------------------------------------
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

  // ---- rendering ----------------------------------------------------------
  const dragging = !!drag?.moved;

  const slot = (at: number, children?: React.ReactNode) => {
    const v = slots?.[at];
    const hot = dragging && drag?.over === at;
    if (!dragging) return <>{children}</>;
    return (
      <div
        data-slot={at}
        data-testid={`slot-${at}`}
        data-ok={v?.ok ? "1" : "0"}
        className={`my-1 flex min-h-10 items-center justify-center rounded-lg border-2 border-dashed px-3 py-2 text-center text-xs transition ${
          v?.ok
            ? hot
              ? "border-[#5fd38d] bg-[#5fd38d]/20 text-[#bff3d3]"
              : "border-[#5fd38d]/50 text-[#5fd38d]/80"
            : hot
              ? "border-[#eb5757] bg-[#eb5757]/15 text-[#ffb4b4]"
              : "border-white/10 text-white/25"
        }`}
      >
        {v?.ok ? (hot ? "Drop here" : "Fits here") : hot ? v?.reason : "Doesn't fit here"}
      </div>
    );
  };

  const shown = base;
  const shownJoints = dragging
    ? shown.slice(1).map((k, i) => ({ id: `d${i}`, lower: shown[i], upper: k, c: connect(data, shown[i], k, { covered: coveredFor(shown) }) }))
    : joints;

  return (
    <div className={`grid gap-8 lg:grid-cols-[240px_minmax(0,1fr)_minmax(0,1fr)] ${dragging ? "cursor-grabbing select-none" : ""}`}>
      {/* tray */}
      <div>
        <h2 className="text-sm font-medium uppercase tracking-wide text-white/40">Parts tray</h2>
        <p className="mt-1 text-xs text-white/40">Drag a block into the build, or tap it to add it where it fits.</p>
        <div className="mt-3 grid gap-2" data-testid="palette">
          {BLOCKS.map((b) => {
            const fits = bestSlot(b.kind) !== null;
            return (
              <div
                key={b.kind}
                onPointerDown={(e) => start(e, b.kind, null)}
                data-testid={`tray-${b.kind}`}
                title={fits ? b.blurb : whyNowhere(b.kind)}
                style={{ touchAction: "none" }}
                className={`flex cursor-grab items-center gap-3 rounded-lg border border-white/10 bg-white/[0.04] p-2 hover:border-white/30 ${
                  fits ? "" : "opacity-40"
                }`}
              >
                <Pic kind={b.kind} />
                <div className="min-w-0">
                  <div className="text-sm text-white">{b.name}</div>
                  <div className="text-[11px] leading-snug text-white/45">{b.blurb}</div>
                </div>
              </div>
            );
          })}
        </div>
        <h2 className="mt-6 text-sm font-medium uppercase tracking-wide text-white/40">Start from</h2>
        <div className="mt-2 flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button
              key={p.name}
              onClick={() => {
                setStack(p.stack);
                setGaps({});
                setNotice(null);
              }}
              className="rounded-full border border-white/15 px-3 py-1 text-xs text-white/70 hover:text-white"
            >
              {p.name}
            </button>
          ))}
        </div>
        <label className="mt-5 flex items-center gap-2 text-sm text-white/70">
          <input type="checkbox" checked={coverOn} onChange={(e) => setCoverOn(e.target.checked)} />
          Gearbox cover around the stages
        </label>
        {stages > 3 && <p className="mt-1 text-xs text-white/40">Covers exist for 1 to 3 stages.</p>}
      </div>

      {/* build area */}
      <div data-build-area className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
        <div className="flex items-baseline justify-between">
          <h2 className="text-sm font-medium uppercase tracking-wide text-white/40">Your build</h2>
          <span className="text-xs text-white/35">top</span>
        </div>
        <div className="mt-2" data-testid="build-stack">
          {shown.length === 0 && !dragging && (
            <div className="flex h-40 items-center justify-center rounded-lg border-2 border-dashed border-white/10 text-sm text-white/35">
              Drag a block here to start
            </div>
          )}
          {slot(shown.length)}
          {[...shown.keys()].reverse().map((i) => {
            const k = shown[i];
            const j = i > 0 ? shownJoints[i - 1] : null;
            const s = j ? shaftOf(j.c) : null;
            return (
              <div key={`${i}-${k}`}>
                <div
                  onPointerDown={(e) => !dragging && start(e, k, i)}
                  data-testid="build-block"
                  data-kind={k}
                  style={{ touchAction: "none" }}
                  className={`relative mx-auto flex w-full max-w-sm cursor-grab items-center gap-3 rounded-lg px-3 text-white ${TILE[k].bg} ${TILE[k].h}`}
                >
                  <Pic kind={k} className="h-10 w-10" />
                  <span className="text-sm">{block(k).name}</span>
                  {!dragging && (
                    <button
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => remove(i)}
                      aria-label={`Remove ${block(k).name}`}
                      className="ml-auto rounded-full px-2 text-lg leading-none text-white/50 hover:text-white"
                    >
                      ×
                    </button>
                  )}
                </div>
                {j && (
                  slot(
                    i,
                    <div className="flex items-center justify-center gap-3 py-1" data-testid="joint">
                      <div className={`h-6 w-2 rounded-sm ${j.c.ok ? "bg-[#f2c94c]" : "bg-[#eb5757]"}`} />
                      {j.c.ok ? (
                        <span className="text-xs text-[#f2c94c]" data-testid="joint-shaft">
                          {j.c.shaft ? `${r2(j.c.shaft.length)} mm shaft (${j.c.shaft.rule.official} design)` : j.c.mount}
                        </span>
                      ) : (
                        <span className="text-xs text-[#eb5757]">{j.c.reason}</span>
                      )}
                      {s && !s.fits && <span className="text-xs text-[#eb5757]">must be {s.min} to {s.max} mm</span>}
                    </div>,
                  )
                )}
              </div>
            );
          })}
          {shown.length > 0 && slot(0)}
        </div>
        <div className="mt-2 flex items-baseline justify-between text-xs text-white/35">
          <span>{dragging && drag?.from !== null ? "Drop outside the build to remove it." : "Drag blocks to move them."}</span>
          <span>bottom</span>
        </div>
        {notice && (
          <p className="mt-3 rounded-lg bg-white/5 px-3 py-2 text-xs text-white/70" data-testid="build-notice">
            {notice}
          </p>
        )}
      </div>

      {/* shafts + parts */}
      <div>
        <h2 className="text-sm font-medium uppercase tracking-wide text-white/40">Shafts for this build</h2>
        <ul className="mt-2 grid gap-2" data-testid="joint-list">
          {joints.length === 0 && <li className="text-xs text-white/40">Two blocks make the first joint.</li>}
          {[...joints.keys()].reverse().map((n) => {
            const j = joints[n];
            const s = shaftOf(j.c);
            return (
              <li key={j.id} className="rounded-lg border border-white/10 p-3 text-xs">
                <div className="text-white/70">
                  {block(j.upper).name} on {block(j.lower).name.toLowerCase()}
                </div>
                {!j.c.ok ? (
                  <p className="mt-1 text-[#eb5757]">{j.c.reason}</p>
                ) : j.c.shaft && s ? (
                  <>
                    <p className="mt-1 text-white/50">
                      Joined on the {j.c.mount}.{" "}
                      <span className="text-[#f2c94c]">
                        {r2(j.c.shaft.length)} mm {s.t.title.toLowerCase()}
                      </span>{" "}
                      (the official {j.c.shaft.rule.official} at no gap).
                    </p>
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
                      <button
                        disabled={!s.fits}
                        onClick={async () => {
                          const f = await makeShaft(j);
                          downloadBlob(f.data, f.name, "model/stl");
                        }}
                        className="rounded-full bg-[#4659BD] px-3 py-1 text-white disabled:opacity-40"
                        data-testid="joint-download"
                      >
                        Download
                      </button>
                      <Link className="text-[#9aa8ff]" href={`/shaft?kind=${s.t.kind}&length=${s.length}`}>
                        shaft builder
                      </Link>
                    </div>
                  </>
                ) : (
                  <p className="mt-1 text-white/50">Joined on the {j.c.mount}.</p>
                )}
              </li>
            );
          })}
        </ul>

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
          {joints
            .filter((j) => j.c.shaft)
            .map((j) => (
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

      {/* the block under the pointer */}
      {dragging && drag && (
        <div
          className="pointer-events-none fixed z-50 flex items-center gap-2 rounded-lg border border-white/30 bg-[#1c2030]/95 px-3 py-2 text-sm text-white shadow-xl"
          style={{ left: drag.x + 12, top: drag.y + 12 }}
          data-testid="drag-ghost"
        >
          <Pic kind={drag.kind} className="h-8 w-8" />
          {block(drag.kind).name}
        </div>
      )}
    </div>
  );
}
