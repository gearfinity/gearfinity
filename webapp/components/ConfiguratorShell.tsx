"use client";
// The module configurator: config-driven sidebar (variant, core fits, swaps,
// parts) + kinematic 3D scene with per-instance select / ghost / hide.
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  colorHex,
  config,
  renderHex,
  corePid,
  defaultFit,
  fitsFor,
  moduleDef,
  partColor,
  slotRows,
  type Slot,
} from "@/lib/config";
import { bundleUrl, youtubeId } from "@/lib/bundles";
import { chainStages, NOMINAL_TEETH } from "@/lib/gear-train";
import { fetchScene, sceneUrl, type SceneData } from "@/lib/scene";
import type { SceneEngine, Inst } from "@/components/viewer/engine";

/** recommended print colour(s) for a part: one dot, or one per colour split */
function ColorDots({ pid, slot }: { pid: string; slot?: Slot }) {
  const split = slot?.color_split;
  const items = split?.length
    ? split.map((c) => ({ color: c.color, label: `${c.qty} ${c.color}${c.note ? ` (${c.note})` : ""}` }))
    : partColor(pid)
      ? [{ color: partColor(pid)!, label: partColor(pid)! }]
      : [];
  if (!items.length) return <span className="w-7" />;
  const title = `print in ${items.map((i) => i.label).join(", ")}`;
  return (
    <span className="flex w-7 justify-end gap-0.5" title={title} aria-label={title}>
      {items.map((i, k) => (
        <span
          key={k}
          className="inline-block h-2.5 w-2.5 rounded-full ring-1 ring-zinc-600"
          style={{ background: colorHex(i.color) }}
        />
      ))}
    </span>
  );
}

const SceneViewer = dynamic(() => import("@/components/viewer/SceneViewer"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center text-sm text-zinc-500">
      loading 3D…
    </div>
  ),
});

interface Selection {
  // inst/group: scene rows; pid: a PARTS row (stem = part ID);
  // stage: a STAGES row (instId = stage index) -> that stage's core
  kind: "inst" | "group" | "pid" | "stage";
  stem: string;
  instId?: number;
}

export interface PartInfo {
  name: string;
  notes: string;
}

export default function ConfiguratorShell({
  moduleId,
  parts = {},
  preview = false,
  builderModules = {},
}: {
  moduleId: string;
  /** the build tool's library module for each variant that has one (lib/builder-data builderModulesFor) */
  builderModules?: Record<string, string>;
  parts?: Record<string, PartInfo>;
  /** unlisted preview module: no print bundle yet, and say so */
  preview?: boolean;
}) {
  const mod = moduleDef(moduleId)!;
  const variantNames = Object.keys(mod.variants);
  const [variant, setVariant] = useState(variantNames[0]);
  const v = mod.variants[variant];

  const [fits, setFits] = useState<string[]>(() => v.stages.map((s) => defaultFit(s)));
  const [swaps, setSwaps] = useState<Record<string, string>>({});
  const [live3d, setLive3d] = useState<Record<string, boolean>>({});
  const [scene, setScene] = useState<SceneData | null>(null);
  const [sceneChecked, setSceneChecked] = useState(false);

  const [playing, setPlaying] = useState(true);
  const [rpm, setRpm] = useState(12);
  const [reversed, setReversed] = useState(false);

  const engineRef = useRef<SceneEngine | null>(null);
  const [groups, setGroups] = useState<Map<string, Inst[]>>(new Map());
  const [selection, setSelection] = useState<Selection | null>(null);
  const [details, setDetails] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [, bump] = useState(0); // re-render after imperative vis changes
  const [engineGen, setEngineGen] = useState(0); // bumps when a scene is built
  const [copied, setCopied] = useState(false);
  const userPicked = useRef(false);
  const rowRefs = useRef(new Map<string, HTMLElement | null>());
  // config state parsed from a shared URL, applied when its variant is active
  const pendingUrl = useRef<{
    forVariant: string;
    fits?: string[];
    swaps?: Record<string, string>;
  } | null>(null);

  // read shareable config from the URL once (client-only; ?v=, ?fits=, ?s.<slot>=)
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const v = q.get("v");
    const fits = q.get("fits")?.split(",");
    const swaps: Record<string, string> = {};
    q.forEach((val, key) => {
      if (key.startsWith("s.")) swaps[key.slice(2)] = val;
    });
    const forVariant = v && mod.variants[v] ? v : variantNames[0];
    pendingUrl.current = {
      forVariant,
      fits,
      swaps: Object.keys(swaps).length ? swaps : undefined,
    };
    if (v && mod.variants[v]) {
      userPicked.current = true;
      setVariant(v);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moduleId]);

  // write the current config back to the URL (shareable links)
  useEffect(() => {
    const q = new URLSearchParams();
    q.set("v", variant);
    const stagesNow = mod.variants[variant]?.stages ?? [];
    if (fits.some((f, i) => f !== defaultFit(stagesNow[i] ?? "middle"))) q.set("fits", fits.join(","));
    for (const [k, val] of Object.entries(swaps)) q.set(`s.${k}`, val);
    const qs = q.toString();
    window.history.replaceState(null, "", `${window.location.pathname}?${qs}`);
  }, [variant, fits, swaps]);

  // which variants have a real scene (for the "3D" tag) — and unless the
  // user already chose, default to the first variant that HAS a 3D scene
  useEffect(() => {
    let alive = true;
    (async () => {
      const entries = await Promise.all(
        variantNames.map(async (name) => {
          try {
            const r = await fetch(sceneUrl(moduleId, name), { method: "HEAD" });
            return [name, r.ok] as const;
          } catch {
            return [name, false] as const;
          }
        }),
      );
      if (!alive) return;
      const liveMap = Object.fromEntries(entries);
      setLive3d(liveMap);
      setVariant((cur) => {
        if (userPicked.current || liveMap[cur]) return cur;
        return variantNames.find((n) => liveMap[n]) ?? cur;
      });
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moduleId]);

  // keep per-stage fits + swaps in sync with whichever variant is active,
  // applying URL-shared state when its target variant becomes active
  useEffect(() => {
    const stages = mod.variants[variant].stages;
    const p = pendingUrl.current;
    if (p && p.forVariant === variant) {
      pendingUrl.current = null;
      setFits(
        stages.map((style, i) => {
          const f = p.fits?.[i];
          return f && fitsFor(style).includes(f) ? f : defaultFit(style);
        }),
      );
      setSwaps(p.swaps ?? {});
    } else {
      setFits(stages.map((s) => defaultFit(s)));
      setSwaps({});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [variant, moduleId]);

  // load the scene for the current variant
  useEffect(() => {
    let alive = true;
    setScene(null);
    setSceneChecked(false);
    setSelection(null);
    setDetails("");
    setGroups(new Map());
    fetchScene(moduleId, variant).then((s) => {
      if (!alive) return;
      setScene(s);
      setSceneChecked(true);
    });
    return () => {
      alive = false;
    };
  }, [moduleId, variant]);

  const regroup = useCallback((insts: Inst[]) => {
    const g = new Map<string, Inst[]>();
    for (const inst of insts) {
      const arr = g.get(inst.stem) ?? [];
      arr.push(inst);
      g.set(inst.stem, arr);
    }
    setGroups(g);
  }, []);

  const onReady = useCallback(
    (engine: SceneEngine, insts: Inst[]) => {
      engineRef.current = engine;
      regroup(insts);
      setEngineGen((n) => n + 1);
    },
    [regroup],
  );

  const clearHighlight = useCallback(() => {
    const e = engineRef.current;
    if (!e) return;
    e.setHighlight(e.insts, false);
  }, []);

  const select = useCallback(
    (sel: Selection | null) => {
      const e = engineRef.current;
      clearHighlight();
      setSelection(sel);
      if (!sel || !e) {
        setDetails("");
        return;
      }
      if (sel.kind === "pid" || sel.kind === "stage") {
        const hits =
          sel.kind === "pid"
            ? e.insts.filter((i) => i.stem.split("_")[0] === sel.stem)
            : e.insts.filter(
                (i) =>
                  i.kin.stage === sel.instId &&
                  ["ring", "sun", "planet"].includes(i.kin.role),
              );
        e.setHighlight(hits, true);
        const label =
          sel.kind === "pid" ? sel.stem : `stage ${(sel.instId ?? 0) + 1} core`;
        setDetails(
          hits.length
            ? `${label}: ${hits.length} in the model`
            : `${label} is not shown in the 3D model`,
        );
        return;
      }
      const insts = groups.get(sel.stem) ?? [];
      if (sel.kind === "inst") {
        const inst = insts.find((i) => i.id === sel.instId);
        if (inst) {
          e.setHighlight([inst], true);
          const rate = e.rateOf(inst);
          setDetails(
            `${inst.src} — ${inst.kin.role}, stage ${inst.kin.stage + 1} — ${rate.toFixed(3)}× input`,
          );
          if (insts.length > 1)
            setExpanded((x) => new Set(x).add(sel.stem));
        }
      } else {
        e.setHighlight(insts, true);
        setDetails(`${sel.stem} — ${insts.length} instances`);
      }
    },
    [groups, clearHighlight],
  );

  const onPick = useCallback(
    (inst: Inst | null) => {
      if (!inst) return select(null);
      if (selection?.kind === "inst" && selection.instId === inst.id)
        return select(null);
      select({ kind: "inst", stem: inst.stem, instId: inst.id });
    },
    [select, selection],
  );

  const toggleVis = useCallback(
    (insts: Inst[], key: "ghost" | "hidden") => {
      const e = engineRef.current;
      if (!e) return;
      const on = !insts.every((i) => i[key]);
      for (const i of insts) {
        i[key] = on;
        e.applyVis(i);
      }
      bump((n) => n + 1);
    },
    [],
  );

  const changeVariant = (name: string) => {
    userPicked.current = true;
    setVariant(name);
  };

  // centre the selected part's sidebar row (3D clicks land mid-list)
  useEffect(() => {
    if (!selection) return;
    const single = (groups.get(selection.stem)?.length ?? 0) === 1;
    const key =
      selection.kind === "inst" && !single
        ? `i:${selection.instId}`
        : `g:${selection.stem}`;
    requestAnimationFrame(() => {
      rowRefs.current
        .get(key)
        ?.scrollIntoView({ block: "center", behavior: "smooth" });
    });
  }, [selection, groups]);

  const ratio = useMemo(
    () => chainStages(v.stages.map(() => NOMINAL_TEETH)).totalRatio,
    [v],
  );
  const rows = useMemo(() => slotRows(moduleId, variant), [moduleId, variant]);

  // unique part IDs of the configured build (cores + selected slot parts)
  const buildPids = useMemo(() => {
    const pids = v.stages.map((style, i) => corePid(style, fits[i] ?? defaultFit(style)));
    for (const { name, slot } of rows) pids.push(swaps[name] ?? slot.recommended);
    return [...new Set(pids)];
  }, [v, fits, rows, swaps]);

  // colour splits in 3D, e.g. the slow (carrier-side) crank handle grey
  const tintFor = useMemo(() => {
    const byPid = new Map<string, Map<string, string>>();
    for (const { name, slot } of rows) {
      if (!slot.color_split) continue;
      const roles = new Map<string, string>();
      for (const c of slot.color_split) if (c.role) roles.set(c.role, renderHex(c.color));
      byPid.set(swaps[name] ?? slot.recommended, roles);
    }
    return (inst: Inst) => {
      const pid = inst.stem.split("_")[0];
      const c = byPid.get(pid)?.get(inst.kin.role) ?? partColor(pid);
      return c ? (c.startsWith("#") ? c : renderHex(c)) : null;
    };
  }, [rows, swaps]);

  // show swapped parts (e.g. CH2 -> CH1) in the 3D model
  const swapMap = useMemo(() => {
    const m: Record<string, string> = {};
    for (const { name, slot } of rows) {
      const to = swaps[name];
      if (to && to !== slot.recommended) m[slot.recommended] = to;
    }
    return m;
  }, [rows, swaps]);
  useEffect(() => {
    const e = engineRef.current;
    if (!e || !engineGen) return;
    let alive = true;
    e.swapParts(swapMap).then((changed) => {
      if (!alive) return;
      // every part in its recommended filament colour: CAD blue/grey -> the
      // configured swatches (CAD values are linear, so they render paler)
      e.tintParts(tintFor, { "4b60ca": renderHex("blue"), "9ea2aa": renderHex("grey") });
      if (!changed) return;
      setSelection(null);
      setDetails("");
      e.setHighlight(e.insts, false);
      regroup(e.insts);
    });
    return () => {
      alive = false;
    };
  }, [swapMap, engineGen, regroup, tintFor]);

  const pickRow = (sel: Selection) =>
    isSel(sel) ? select(null) : select(sel);
  const selRowCls = (sel: Selection) =>
    isSel(sel) ? "bg-blue-950 outline outline-1 outline-blue-700" : "";

  const isSel = (sel: Selection) =>
    selection &&
    selection.kind === sel.kind &&
    selection.stem === sel.stem &&
    selection.instId === sel.instId;

  return (
    <div className="flex flex-col md:h-[calc(100dvh-3.25rem)] md:flex-row">
      {/* sidebar: below the viewer on mobile, fixed column on md+ */}
      <aside className="order-2 w-full shrink-0 border-t border-zinc-800 bg-zinc-950 p-4 text-sm md:order-1 md:w-80 md:overflow-y-auto md:border-r md:border-t-0">
        {preview && (
          <p className="mb-3 rounded-lg border border-amber-700/60 bg-amber-950/40 px-3 py-2 text-xs leading-snug text-amber-200">
            Preview. This module is not published: part numbers marked new are
            provisional and there are no print files yet.
          </p>
        )}
        <h2 className="section-h">Variant</h2>
        <select
          className="input w-full"
          value={variant}
          onChange={(e) => changeVariant(e.target.value)}
        >
          {variantNames.map((name) => (
            <option key={name} value={name}>
              {name}
              {live3d[name] ? " ● 3D" : ""}
            </option>
          ))}
        </select>

        <div className="mt-3 flex gap-2">
          {!preview && (
            <a
              href={bundleUrl(moduleId, variant)}
              className="flex-1 rounded-lg bg-[#4659BD] px-3 py-2 text-center text-sm font-medium text-white transition hover:bg-[#5a6fd6]"
            >
              ⬇ Download print files
            </a>
          )}
          <button
            className="btn shrink-0"
            title="copy a shareable link to this configuration"
            onClick={() => {
              navigator.clipboard
                .writeText(window.location.href)
                .then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1600);
                })
                .catch(() => {});
            }}
          >
            {copied ? "✓ copied" : "🔗 share"}
          </button>
        </div>
        {!preview && builderModules[variant] && (
          <>
            <a
              href={`/assemble?module=${encodeURIComponent(builderModules[variant])}`}
              className="btn mt-2 block w-full text-center"
              title="open this module in the build tool as a build you can change"
              data-testid="open-in-builder"
              data-module={builderModules[variant]}
            >
              Open in builder
            </a>
            {(Object.keys(swaps).length > 0 || fits.some((f, i) => f !== defaultFit(v.stages[i] ?? "middle"))) && (
              <p className="mt-1 text-[0.7rem] leading-snug text-zinc-500" data-testid="open-in-builder-note">
                Opens the standard {variant} build: part swaps and fits are not carried over yet.
              </p>
            )}
          </>
        )}
        {!preview && (
          <p className="mt-1.5 text-[0.7rem] leading-snug text-zinc-500">
            Zip of every STL for the recommended {variant} build, already in
            print orientation.
          </p>
        )}

        <h2 className="section-h">Stages</h2>
        {v.stages.map((style, i) => (
          <div
            key={i}
            className={`row cursor-pointer rounded px-1 hover:bg-zinc-900 ${selRowCls({ kind: "stage", stem: "stage", instId: i })}`}
            title="highlight this stage's core in the 3D model"
            onClick={() => pickRow({ kind: "stage", stem: "stage", instId: i })}
          >
            <span className="flex-1 text-zinc-400">
              stage {i + 1} · {style}
            </span>
            <select
              className="input"
              onClick={(e) => e.stopPropagation()}
              value={fits[i]}
              onChange={(e) =>
                setFits((f) => f.map((x, j) => (j === i ? e.target.value : x)))
              }
            >
              {fitsFor(style).map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
            <span className="w-20 text-right font-mono text-xs">
              {corePid(style, fits[i])}
            </span>
            <ColorDots pid={corePid(style, fits[i])} />
          </div>
        ))}

        <h2 className="section-h">Parts</h2>
        <p className="-mt-1 mb-1 text-[0.68rem] text-zinc-500">
          Dots show the recommended print colour (hover for detail).
        </p>
        {rows.map(({ name, slot, qty }) => {
          const pid = swaps[name] ?? slot.recommended;
          return (
          <div
            key={name}
            className={`row cursor-pointer rounded px-1 hover:bg-zinc-900 ${selRowCls({ kind: "pid", stem: pid })}`}
            title="highlight in the 3D model"
            onClick={() => pickRow({ kind: "pid", stem: pid })}
          >
            <span className="flex-1 text-xs text-zinc-400">
              {name.replace(/_/g, " ")}
            </span>
            {slot.alternatives?.length ? (
              <select
                className="input"
                onClick={(e) => e.stopPropagation()}
                value={swaps[name] ?? slot.recommended}
                onChange={(e) =>
                  setSwaps((s) => ({ ...s, [name]: e.target.value }))
                }
              >
                {[slot.recommended, ...slot.alternatives].map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            ) : (
              <span className="font-mono text-xs">{slot.recommended}</span>
            )}
            <ColorDots pid={pid} slot={slot} />
            <span className="w-8 text-right text-xs text-zinc-500">×{qty}</span>
          </div>
          );
        })}

        <details className="mt-3">
          <summary className="cursor-pointer text-xs text-zinc-400 hover:text-zinc-200">
            Print settings per part
          </summary>
          <div className="mt-2 space-y-3">
            {buildPids
              .filter((pid) => parts[pid])
              .map((pid) => (
                <div key={pid}>
                  <div className="text-xs font-semibold">
                    {pid}{" "}
                    <span className="font-normal text-zinc-500">
                      {parts[pid].name}
                    </span>
                  </div>
                  {parts[pid].notes && (
                    <pre className="mt-1 whitespace-pre-wrap rounded bg-zinc-900 p-2 font-sans text-[0.68rem] leading-relaxed text-zinc-400">
                      {parts[pid].notes}
                    </pre>
                  )}
                </div>
              ))}
          </div>
        </details>

        {groups.size > 0 && (
          <>
            <h2 className="section-h">Scene parts</h2>
            {[...groups.entries()].map(([stem, insts]) => {
              const id = stem.split("_")[0];
              const label =
                /^[A-Z]/.test(id) && id.length <= 8 ? id : stem.slice(0, 22);
              const open = expanded.has(stem);
              return (
                <div key={stem}>
                  <div
                    ref={(el) => {
                      rowRefs.current.set(`g:${stem}`, el);
                    }}
                    className={`row cursor-pointer rounded px-1 hover:bg-zinc-900 ${
                      isSel({ kind: insts.length === 1 ? "inst" : "group", stem, instId: insts.length === 1 ? insts[0].id : undefined })
                        ? "bg-blue-950 outline outline-1 outline-blue-700"
                        : ""
                    }`}
                    onClick={() =>
                      insts.length === 1
                        ? onPick(insts[0])
                        : isSel({ kind: "group", stem })
                          ? select(null)
                          : select({ kind: "group", stem })
                    }
                  >
                    <span
                      className="w-4 select-none text-zinc-500"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (insts.length > 1)
                          setExpanded((x) => {
                            const n = new Set(x);
                            if (n.has(stem)) n.delete(stem);
                            else n.add(stem);
                            return n;
                          });
                      }}
                    >
                      {insts.length > 1 ? (open ? "▾" : "▸") : ""}
                    </span>
                    <span className="flex-1">
                      <b>{label}</b>{" "}
                      <span className="text-xs text-zinc-500">
                        ×{insts.length}
                      </span>
                    </span>
                    <VisButtons
                      ghost={insts.every((i) => i.ghost)}
                      hidden={insts.every((i) => i.hidden)}
                      onGhost={() => toggleVis(insts, "ghost")}
                      onHide={() => toggleVis(insts, "hidden")}
                    />
                  </div>
                  {open &&
                    insts.map((inst, i) => (
                      <div
                        key={inst.id}
                        ref={(el) => {
                          rowRefs.current.set(`i:${inst.id}`, el);
                        }}
                        className={`row cursor-pointer rounded py-0.5 pl-6 pr-1 text-xs hover:bg-zinc-900 ${
                          isSel({ kind: "inst", stem, instId: inst.id })
                            ? "bg-blue-950 outline outline-1 outline-blue-700"
                            : ""
                        }`}
                        onClick={() => onPick(inst)}
                      >
                        <span className="flex-1">
                          #{i + 1}{" "}
                          <span className="text-zinc-500">
                            {inst.kin.role === "static"
                              ? "static"
                              : `${inst.kin.role} · s${inst.kin.stage + 1}`}
                          </span>
                        </span>
                        <VisButtons
                          ghost={inst.ghost}
                          hidden={inst.hidden}
                          onGhost={() => toggleVis([inst], "ghost")}
                          onHide={() => toggleVis([inst], "hidden")}
                        />
                      </div>
                    ))}
                </div>
              );
            })}
          </>
        )}

        <div className="mt-4 rounded-lg border border-zinc-800 bg-zinc-900 p-3">
          <div className="text-xl font-bold">{ratio.toFixed(2)} : 1</div>
          <div className="mt-0.5 text-xs text-zinc-500">
            {v.stages.length} stage{v.stages.length > 1 ? "s" : ""} · exact
            (36:7 per stage, teeth 14/22/58)
          </div>
        </div>

        {youtubeId(mod.assembly_video) && (
          <>
            <h2 className="section-h">Assembly video</h2>
            <div className="aspect-video overflow-hidden rounded-lg border border-zinc-800">
              <iframe
                src={`https://www.youtube-nocookie.com/embed/${youtubeId(mod.assembly_video)}`}
                title={`${mod.name} assembly video`}
                allow="accelerometer; encrypted-media; picture-in-picture"
                allowFullScreen
                loading="lazy"
                className="h-full w-full"
              />
            </div>
          </>
        )}
      </aside>

      {/* viewport: fixed height on mobile so the page scrolls to the sidebar */}
      <div className="relative order-1 h-[58dvh] min-w-0 md:order-2 md:h-auto md:flex-1">
        {scene ? (
          <SceneViewer
            scene={scene}
            playing={playing}
            rpm={rpm}
            reversed={reversed}
            onReady={onReady}
            onPick={onPick}
          />
        ) : (
          <div className="flex h-full items-center justify-center p-8 text-center text-sm text-zinc-500">
            {sceneChecked
              ? "3D scene for this variant hasn't been generated yet — its display assembly is still to be exported from SolidWorks."
              : "loading scene…"}
          </div>
        )}

        {details && (
          <div className="absolute left-3 top-3 rounded bg-zinc-950/80 px-2 py-1 text-xs text-zinc-400">
            {details}
          </div>
        )}

        {scene && (scene as { _derived?: unknown })._derived ? (
          <div className="absolute right-3 top-3 max-w-[60%] rounded bg-zinc-950/80 px-2 py-1 text-right text-xs text-zinc-500">
            Approximate view, built from the 2-stage model
          </div>
        ) : null}

        {scene && (
          <div className="absolute bottom-3 left-1/2 flex max-w-[96%] -translate-x-1/2 items-center gap-2 rounded-full border border-zinc-800 bg-zinc-950/90 px-3 py-1.5 text-xs backdrop-blur sm:bottom-4 sm:gap-3 sm:px-4 sm:py-2">
            <button className="btn" onClick={() => setPlaying((p) => !p)}>
              {playing ? "⏸" : "▶"}
              <span className="hidden sm:inline">
                {playing ? " pause" : " play"}
              </span>
            </button>
            <button className="btn" onClick={() => setReversed((r) => !r)}>
              ⇄<span className="hidden sm:inline"> reverse</span>
            </button>
            <label className="flex items-center gap-2">
              <span className="hidden sm:inline">speed</span>
              <input
                type="range"
                min={2}
                max={60}
                value={rpm}
                onChange={(e) => setRpm(+e.target.value)}
                className="w-24 accent-[#00A3FF] sm:w-36"
              />
            </label>
            <span className="whitespace-nowrap text-zinc-500">{rpm} rpm</span>
          </div>
        )}
      </div>
    </div>
  );
}

function VisButtons({
  ghost,
  hidden,
  onGhost,
  onHide,
}: {
  ghost: boolean;
  hidden: boolean;
  onGhost: () => void;
  onHide: () => void;
}) {
  return (
    <span className="flex gap-1">
      <button
        title="transparent"
        className={`vbtn ${ghost ? "vbtn-on" : ""}`}
        onClick={(e) => {
          e.stopPropagation();
          onGhost();
        }}
      >
        ◐
      </button>
      <button
        title="hide / show"
        className={`vbtn ${hidden ? "vbtn-on" : ""}`}
        onClick={(e) => {
          e.stopPropagation();
          onHide();
        }}
      >
        👁
      </button>
    </span>
  );
}

// re-export config for convenience in pages
export { config };
