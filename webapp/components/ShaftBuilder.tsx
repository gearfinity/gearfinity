"use client";
// Drive shaft builder: pick one of the four shaft designs, set the length by
// typing it or dragging the end of the shaft, see it in 3D, download the STL.
import { useEffect, useMemo, useRef, useState } from "react";
import MeshViewer from "@/components/viewer/MeshViewer";
import { downloadBlob, readStl, soupToGeometry, writeStl, type Soup } from "@/lib/stl";
import {
  lengthLimits,
  MAX_LENGTH,
  SHAFT_TEMPLATES,
  shaftFileName,
  stretchShaft,
  type ShaftKind,
} from "@/lib/shaft";

const round1 = (n: number) => Math.round(n * 10) / 10;

export default function ShaftBuilder({
  initialKind = "normal-flange",
  initialLength,
}: {
  initialKind?: ShaftKind;
  initialLength?: number;
}) {
  const [kind, setKind] = useState<ShaftKind>(initialKind);
  const t = SHAFT_TEMPLATES.find((x) => x.kind === kind)!;
  const [optId, setOptId] = useState(t.options[0].id);
  const opt = t.options.find((o) => o.id === optId) ?? t.options[0];
  const [min, max] = lengthLimits(t, opt);
  const [length, setLength] = useState(initialLength ?? t.length);
  const [text, setText] = useState(String(initialLength ?? t.length));
  const [templates, setTemplates] = useState<Record<string, Soup>>({});

  // load the four official shafts once
  useEffect(() => {
    let alive = true;
    for (const tpl of SHAFT_TEMPLATES) {
      fetch(tpl.url)
        .then((r) => r.arrayBuffer())
        .then((b) => alive && setTemplates((m) => ({ ...m, [tpl.kind]: readStl(b) })));
    }
    return () => {
      alive = false;
    };
  }, []);

  const clamp = (n: number) => Math.min(max, Math.max(min, round1(n)));
  const apply = (n: number) => {
    const v = clamp(n);
    setLength(v);
    setText(String(v));
  };

  // keep the length legal when the design changes
  useEffect(() => {
    apply(length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, optId]);

  const soup = useMemo(() => {
    const src = templates[kind];
    return src ? stretchShaft(src, t, opt, clamp(length)) : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templates, kind, optId, length]);
  // lay the shaft along X so it fills the wide viewer
  const geometry = useMemo(() => (soup ? soupToGeometry(soup).rotateY(Math.PI / 2) : undefined), [soup]);

  // drag ruler
  const svg = useRef<SVGSVGElement>(null);
  const dragging = useRef(false);
  const W = 640, PAD = 30;
  const scale = (W - 2 * PAD) / MAX_LENGTH;
  const onMove = (clientX: number) => {
    const r = svg.current?.getBoundingClientRect();
    if (!r) return;
    const x = ((clientX - r.left) / r.width) * W;
    apply((x - PAD) / scale);
  };

  return (
    <div className="grid gap-8 lg:grid-cols-[3fr_2fr]">
      <div>
        <MeshViewer geometry={geometry} color="#5a6fd6" className="h-[380px] w-full" refit />
        <div className="mt-4 rounded-xl border border-white/10 bg-white/[0.03] p-3">
          <svg
            ref={svg}
            viewBox={`0 0 ${W} 70`}
            className="w-full touch-none select-none"
            data-testid="shaft-ruler"
            onPointerDown={(e) => {
              dragging.current = true;
              (e.target as Element).setPointerCapture?.(e.pointerId);
              onMove(e.clientX);
            }}
            onPointerMove={(e) => dragging.current && onMove(e.clientX)}
            onPointerUp={() => (dragging.current = false)}
          >
            {Array.from({ length: MAX_LENGTH / 10 + 1 }, (_, i) => (
              <g key={i}>
                <line x1={PAD + i * 10 * scale} x2={PAD + i * 10 * scale} y1={48} y2={i % 5 ? 53 : 58} stroke="#ffffff40" />
                {i % 5 === 0 && (
                  <text x={PAD + i * 10 * scale} y={68} fontSize="9" fill="#ffffff70" textAnchor="middle">
                    {i * 10}
                  </text>
                )}
              </g>
            ))}
            <rect x={PAD} y={18} width={Math.max(2, length * scale)} height={18} rx={3} fill="#4659BD" />
            {kind.endsWith("flange") && <rect x={PAD - 2} y={14} width={4} height={26} rx={1} fill="#7f8cff" />}
            <rect x={PAD + min * scale} y={10} width={1} height={34} fill="#ffffff30" />
            <circle cx={PAD + length * scale} cy={27} r={9} fill="#fff" stroke="#4659BD" strokeWidth={3} className="cursor-ew-resize" />
          </svg>
          <p className="text-xs text-white/40">Drag the white handle, or type a length on the right.</p>
        </div>
      </div>
      <div>
        <h2 className="text-sm font-medium uppercase tracking-wide text-white/40">Design</h2>
        <div className="mt-2 grid gap-2">
          {SHAFT_TEMPLATES.map((x) => (
            <button
              key={x.kind}
              onClick={() => {
                setKind(x.kind);
                setOptId(x.options[0].id);
              }}
              data-testid={`kind-${x.kind}`}
              className={`rounded-lg border px-3 py-2 text-left ${
                x.kind === kind ? "border-[#7f8cff] bg-[#4659BD]/20" : "border-white/10 hover:border-white/30"
              }`}
            >
              <div className="text-sm text-white">{x.title}</div>
              <div className="text-xs text-white/45">{x.blurb}</div>
            </button>
          ))}
        </div>

        <h2 className="mt-6 text-sm font-medium uppercase tracking-wide text-white/40">Length</h2>
        <div className="mt-2 flex items-center gap-2">
          <input
            type="number"
            step="0.1"
            min={min}
            max={max}
            value={text}
            data-testid="shaft-length"
            onChange={(e) => {
              setText(e.target.value);
              const n = parseFloat(e.target.value);
              if (Number.isFinite(n) && n >= min && n <= max) setLength(round1(n));
            }}
            onBlur={() => apply(parseFloat(text) || length)}
            className="w-28 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-white focus:border-white/40 focus:outline-none"
          />
          <span className="text-white/60">mm overall</span>
        </div>
        <input
          type="range"
          min={min}
          max={max}
          step={0.1}
          value={length}
          onChange={(e) => apply(parseFloat(e.target.value))}
          className="mt-3 w-full"
          aria-label="Shaft length"
        />
        <p className="mt-1 text-xs text-white/40">
          {min} to {max} mm. The official {t.baseId} is {t.length} mm.
        </p>

        {t.options.length > 1 && (
          <>
            <h2 className="mt-6 text-sm font-medium uppercase tracking-wide text-white/40">Where the length changes</h2>
            <div className="mt-2 grid gap-1">
              {t.options.map((o) => (
                <label key={o.id} className="flex items-center gap-2 text-sm text-white/75">
                  <input type="radio" name="opt" checked={o.id === opt.id} onChange={() => setOptId(o.id)} />
                  {o.label}
                </label>
              ))}
            </div>
          </>
        )}

        <button
          disabled={!soup}
          data-testid="shaft-download"
          onClick={() =>
            soup &&
            downloadBlob(
              writeStl(soup, `Gearfinity ${t.baseId} custom ${length} mm`),
              shaftFileName(t, opt, length),
              "model/stl",
            )
          }
          className="mt-8 w-full rounded-full bg-[#4659BD] px-5 py-3 text-sm font-medium text-white hover:bg-[#5a6fd6] disabled:opacity-50"
        >
          {soup ? `Download ${shaftFileName(t, opt, length)}` : "Loading shaft..."}
        </button>
        <p className="mt-3 text-xs leading-relaxed text-white/45">
          Print it like the official shafts: 100% infill, no supports. Both ends and the lock
          are exactly the official design; only the straight part of the shaft changes length.
          {kind.startsWith("lockable") &&
            " The lock always stays right beside the tip, so that end connects to a crank shaft."}
        </p>
      </div>
    </div>
  );
}
