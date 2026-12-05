"use client";
// Pick a module configuration, get the exact print plates for it.
import { useMemo, useState } from "react";
import { makeZip } from "@/lib/zip";
import { downloadBlob } from "@/lib/stl";
import SizeToggle, { usePreviewSize } from "./SizeToggle";

export interface PlateInfo {
  colour: string;
  prints: string;
  settings?: string;
  minutes?: number;
  grams?: number;
}
export interface PlateSet {
  module: string;
  name: string;
  variant: string;
  plates: { file: string; times: number }[];
  note?: string;
}

const COLOURS: Record<string, string> = { blue: "#4b60ca", grey: "#9a9ca3" };

function hm(min: number) {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h ? `${h} h ${m} min` : `${m} min`;
}

export default function PlatesPicker({ sets, plates }: { sets: PlateSet[]; plates: Record<string, PlateInfo> }) {
  const modules = useMemo(() => {
    const m: { id: string; name: string }[] = [];
    for (const s of sets) if (!m.some((x) => x.id === s.module)) m.push({ id: s.module, name: s.name });
    return m;
  }, [sets]);
  const [mod, setMod] = useState(modules[0]?.id ?? "");
  const variants = sets.filter((s) => s.module === mod);
  const [variant, setVariant] = useState(variants[0]?.variant ?? "");
  const set = sets.find((s) => s.module === mod && s.variant === variant) ?? variants[0];
  const [busy, setBusy] = useState(false);
  const [size, setSize] = usePreviewSize("plates");

  const totals = useMemo(() => {
    let minutes = 0, grams = 0, count = 0;
    const byColour: Record<string, number> = {};
    for (const p of set?.plates ?? []) {
      const info = plates[p.file.replace(/\.3mf$/, "")];
      count += p.times;
      if (info?.minutes) minutes += info.minutes * p.times;
      if (info?.grams) {
        grams += info.grams * p.times;
        byColour[info.colour] = (byColour[info.colour] ?? 0) + info.grams * p.times;
      }
    }
    return { minutes, grams, count, byColour };
  }, [set, plates]);

  async function downloadAll() {
    if (!set) return;
    setBusy(true);
    try {
      const files = await Promise.all(
        set.plates.map(async (p) => {
          const r = await fetch(`/catalog/plates/${p.file}`);
          return { name: p.file, data: new Uint8Array(await r.arrayBuffer()) };
        }),
      );
      const readme =
        `Gearfinity ${set.name}, ${set.variant}\n\n` +
        set.plates.map((p) => `${p.file}  print ${p.times}x`).join("\n") +
        `\n\nPrint each plate the number of times shown. Settings are inside each plate file.\n`;
      files.push({ name: "README.txt", data: new TextEncoder().encode(readme) });
      downloadBlob(makeZip(files), `gearfinity-${set.module}-${set.variant}-plates.zip`, "application/zip");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Module">
        {modules.map((m) => (
          <button
            key={m.id}
            onClick={() => {
              setMod(m.id);
              setVariant(sets.find((s) => s.module === m.id)?.variant ?? "");
            }}
            className={`rounded-full px-4 py-1.5 text-sm ${
              m.id === mod ? "bg-[#4659BD] text-white" : "border border-white/15 text-white/60 hover:text-white"
            }`}
          >
            {m.name}
          </button>
        ))}
      </div>
      {variants.length > 1 && (
        <div className="mt-3 flex flex-wrap gap-2" aria-label="Configuration">
          {variants.map((v) => (
            <button
              key={v.variant}
              onClick={() => setVariant(v.variant)}
              className={`rounded-full px-3 py-1 text-xs ${
                v.variant === set?.variant ? "bg-white/15 text-white" : "border border-white/10 text-white/50 hover:text-white"
              }`}
            >
              {v.variant}
            </button>
          ))}
        </div>
      )}
      {set && (
        <div className="mt-6 rounded-xl border border-white/10 bg-white/[0.03] p-5" data-testid="plate-set">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="text-lg font-medium text-white">
                {set.name} <span className="text-white/45">{set.variant}</span>
              </div>
              <div className="mt-1 text-sm text-white/55">
                {totals.count} plate prints
                {totals.minutes ? ` · about ${hm(totals.minutes)} of printing` : ""}
                {totals.grams ? ` · ${Math.round(totals.grams)} g of filament` : ""}
                {Object.keys(totals.byColour).length > 0 &&
                  ` (${Object.entries(totals.byColour)
                    .map(([c, g]) => `${Math.round(g)} g ${c}`)
                    .join(", ")})`}
              </div>
            </div>
            <button
              onClick={downloadAll}
              disabled={busy}
              data-testid="download-all"
              className="rounded-full bg-[#4659BD] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#5a6fd6] disabled:opacity-50"
            >
              {busy ? "Preparing..." : "Download all plates (.zip)"}
            </button>
          </div>
          {set.note && (
            <p className="mt-3 text-xs text-white/45">
              One plate in this set comes from another module, to cover a few parts the module&apos;s own plates leave short.
            </p>
          )}
          <div className="mt-5 flex justify-end">
            <SizeToggle size={size} onChange={setSize} />
          </div>
          <ul className={size === "large" ? "mt-3 grid gap-4 sm:grid-cols-2" : "mt-3 divide-y divide-white/10"}>
            {set.plates.map((p) => {
              const key = p.file.replace(/\.3mf$/, "");
              const info = plates[key];
              return (
                <li
                  key={p.file}
                  className={
                    size === "large"
                      ? "flex flex-col gap-3 rounded-lg border border-white/10 p-3"
                      : "flex flex-col gap-3 py-3 sm:flex-row sm:items-start sm:justify-between"
                  }
                  data-testid="plate-row"
                >
                  <div className={size === "large" ? "flex flex-col gap-3" : "flex min-w-0 items-start gap-4"}>
                  <a
                    href={`/previews/plates/${encodeURIComponent(key)}.webp`}
                    target="_blank"
                    rel="noreferrer"
                    className={`block shrink-0 overflow-hidden rounded-lg bg-[#15171c] ${size === "large" ? "aspect-[4/3] w-full" : "h-20 w-28"}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={`/previews/plates/${encodeURIComponent(key)}.webp`}
                      alt={`3D view of plate ${key}`}
                      loading="lazy"
                      data-testid="plate-preview"
                      className="h-full w-full object-contain"
                    />
                  </a>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      {info && (
                        <span className="inline-block h-3 w-3 rounded-full" style={{ background: COLOURS[info.colour] ?? "#888" }} title={info.colour} />
                      )}
                      <span className="font-mono text-sm text-white">{p.file}</span>
                      {p.times > 1 && <span className="rounded bg-white/10 px-1.5 text-xs text-white">print {p.times}×</span>}
                    </div>
                    {info && <div className="mt-1 text-xs text-white/45">{info.prints}</div>}
                    {info?.minutes && (
                      <div className="mt-0.5 text-xs text-white/35">
                        {info.colour} · {hm(info.minutes)} · {info.grams} g each
                      </div>
                    )}
                  </div>
                  </div>
                  <a
                    href={`/catalog/plates/${p.file}`}
                    download
                    className="shrink-0 self-start rounded-full border border-white/20 px-3 py-1 text-xs text-white/80 hover:border-white/50"
                  >
                    Download
                  </a>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
