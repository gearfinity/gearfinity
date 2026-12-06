"use client";
// Free-form 3D build tool. Pick a part or a ready-made group in the tray; every
// free connector in the build that it fits lights up; click one and the part
// snaps there. Parts that run into each other turn red. All joining rules live
// in lib/build3d (connectors) and lib/collide (intersection check); the scene is
// BuildScene.ts and the panels are their own files; this file holds the state.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import {
  bestFit,
  candidates,
  closestTo,
  connKey,
  familyOf,
  findMates,
  learnFaceGaps,
  makeItem,
  mateOptions,
  matchingConnector,
  matrixFromRowMajor,
  missingPins,
  placeOptions,
  setFaceGaps,
  settleSpin,
  suggestShaft,
  interfaceReport,
  isPinPart,
  itemAt,
  loosePins,
  vets,
  worldConnectors,
  type ConnectorDef,
  type ConnectorType,
  type Clash,
  type CustomShaft,
  type Fit,
  type PendingItem,
  type PendingPart,
  type Placed,
} from "@/lib/build3d";
import { findCollisions, type Body } from "@/lib/collide";
import { planRun, type RunOpts, type RunPlan } from "@/lib/kin";
import type { MechPart } from "@/lib/mech";
import { lengthLimits, SHAFT_TEMPLATES, shaftFileName } from "@/lib/shaft";
import { downloadBlob, writeStl } from "@/lib/stl";
import {
  allKeys,
  clickTarget,
  dissolve,
  emptyTree,
  exactAsm,
  fromTemplate,
  groupSelection,
  insertTemplate,
  leaves,
  moveInto,
  toTemplate,
  pathOf,
  reconcile,
  rename,
  visibleRows,
  type BuildTree as Tree,
  type Child,
  type Row,
  type TplNode,
} from "@/lib/tree";
import { DocError, parseDoc, rowMajor, serialize, type BuildDoc, type PlainPart } from "@/lib/doc";
import { decodeShare, encodeShare, LINK_LIMIT } from "@/lib/share";
import {
  CLOUD_DRAFT,
  clearCloudDraft,
  deleteAssembly,
  markCloud,
  deleteBuild,
  loadStore,
  renameBuild,
  saveAssembly,
  saveBuild,
  saveDraft,
  setNextNotice,
  StoreError,
  takeNextNotice,
  type SavedBuild,
} from "@/lib/store";
import { cloud, CloudError, type BuildSummary } from "@/lib/cloud";
import { makeZip } from "@/lib/zip";
import { BuildScene, type Look } from "./BuildScene";
import { geoKey, loadGeometry, loadSoup, registerBuildMeshes, shaftTemplate, stretchConnectors, type Loaded } from "./geometry";
import { RunBar, type RunChoice, type RunEnds } from "./RunBar";
import { BuildTree, type RowAction, type SelectMode } from "./BuildTree";
import { PartsPanel } from "./PartsPanel";
import { SelectionPanel } from "./SelectionPanel";
import { makeTestHook } from "./testHook";
import { LIBRARY_TAB, Tray } from "./Tray";
import { BuildBar, OpenDialog, ShareDialog, type ShortLink } from "./BuildBar";
import { useCloud } from "./useCloud";
import { ConflictDialog } from "./ConflictDialog";
import { MigrateDialog } from "./MigrateDialog";
import { ReportDialog } from "./ReportDialog";
import { ShareBanner } from "./ShareBanner";
import { docParts, skippedNotice, uidsByU } from "./hydrate";
import { btn, btnMain, type Adjust, type LibEntry, type Pending, type SharedInfo, type TrayPart } from "./types";
import { MARKER_COLOR } from "./BuildScene";

export type { TrayPart, LibEntry, SharedInfo } from "./types";
export type { Look } from "./BuildScene";

interface Props {
  parts: Record<string, TrayPart>;
  types: Record<string, ConnectorType>;
  /** the Gearfinity library: modules, groups and building blocks (data/assemblies.json) */
  library: LibEntry[];
  groups: string[];
  /** connectors.json version, stamped on saved builds */
  catalog?: string;
  /** the /b/ share page: the build to show; the local draft is neither read nor written */
  initialDoc?: BuildDoc;
  shared?: SharedInfo;
  /** how each part moves when the build runs (data/mech.json) */
  mech?: Record<string, MechPart>;
}

const NO_MECH: Record<string, MechPart> = {};

/** a run setting: the input part (and body) and the way it turns */
interface RunPick {
  uid: number;
  body?: string;
  w?: number[];
}

/** "Crank Handle CH2", or "Sun of PGC5MT" for a body other than the part's main one */
function bodyLabel(uid: number, body: string, pid: Map<number, string>, parts: Record<string, TrayPart>): string {
  const id = pid.get(uid) ?? "";
  const n = parts[id]?.name ?? id;
  return body === "main" ? `${n} ${id}` : `${body[0].toUpperCase()}${body.slice(1)} of ${id}`;
}

/** The two ends of the turning chain, each as its outermost moving part (lib/kin inputEnd and the
 *  ratio part: a crank, a fan or a bare shaft end): the drive's rotor, and the rotor farthest from
 *  it, with the output's signed rate. */
function runEnds(plan: RunPlan | null, placed: Placed[], parts: Record<string, TrayPart>, mech: Record<string, MechPart>): RunEnds | null {
  if (!plan?.ok || !plan.input) return null;
  const pid = new Map(placed.map((p) => [p.uid, p.partId]));
  const end = (uid: number, body: string) => ({ uid, value: body === "main" ? `${uid}` : `${uid}:${body}`, label: bodyLabel(uid, body, pid, parts) });
  // the drive's own rotor, named by its outermost part (a crank handle or a bare shaft, not a sun gear)
  const ie = plan.inputEnd ?? plan.input;
  const input = end(ie.uid, ie.body);
  const r = plan.ratio;
  // two of the same part at the two ends (a crank handle on each shaft): say which is which
  const outEnd = (uid: number, body: string) => {
    const e = end(uid, body);
    return e.label === input.label ? { ...e, label: `${e.label} (far end)` } : e;
  };
  const undriven = plan.notes.some((n) => n.kind === "undriven");
  // a fan or crank that is in the build but not on the drive: what the far end is probably waiting for
  const loose = [...new Set(plan.notes.filter((n) => n.kind === "undriven").flatMap((n) => n.uids))].map((u) => ({ u, id: pid.get(u) ?? "" }));
  const waiting = loose.find((x) => mech[x.id]?.output === "fan") ?? loose.find((x) => mech[x.id]?.input === "crank");
  if (r && !r.end) {
    // the far rotor is only a gear inside a stage (a sun with nothing on it): never an output end
    const inside = bodyLabel(pid.has(r.uid) ? r.uid : input.uid, "main", pid, parts);
    const note = waiting
      ? `Nothing turns at the far end yet: ${bodyLabel(waiting.u, "main", pid, parts)} is not connected to the drive.`
      : `The far end of the drive is inside ${inside}, with nothing fitted to it.`;
    return { input, output: null, rate: null, note };
  }
  if (!r) return { input, output: null, rate: null, note: undriven ? "Nothing else turns with this drive; the other parts are not connected to it." : "Nothing else turns with this drive." };
  const q = plan.rates[r.key];
  const sign = q && q.n.startsWith("-") ? -1 : 1;
  return { input, output: outEnd(r.uid, r.body), rate: sign * r.value, note: undriven ? "Some parts are not on this chain." : null };
}

/** One choice per drivable rotor of a plan: parts that move together on one line are one rotor;
 *  a crank part stands for its rotor, a printed core's sun for a rotor with nothing else on it. */
function runChoices(plan: RunPlan | null, placed: Placed[], parts: Record<string, TrayPart>, mech: Record<string, MechPart>): { choices: RunChoice[]; drivable: Set<number> } {
  const choices: RunChoice[] = [];
  const drivable = new Set<number>();
  if (!plan) return { choices, drivable };
  const pid = new Map(placed.map((p) => [p.uid, p.partId]));
  const name = (uid: number, body: string) => bodyLabel(uid, body, pid, parts);
  const groups = new Map<string, { uid: number; body: string }[]>();
  for (const m of plan.motions) {
    if (m.steps.length !== 1 || mech[pid.get(m.uid) ?? ""]?.bodies.find((b) => b.id === m.body)?.role === "planet") continue;
    const st = m.steps[0];
    const d = new THREE.Vector3(...st.dir).normalize();
    const sgn = Math.sign(d.z || d.y || d.x) || 1;
    d.multiplyScalar(sgn);
    const o = new THREE.Vector3(...st.origin);
    o.addScaledVector(d, -o.dot(d));
    const key = `${sgn * st.rate > 0 ? "+" : "-"}${st.q.n.replace("-", "")}/${st.q.d}|${d.toArray().map((x) => x.toFixed(2))}|${o.toArray().map((x) => x.toFixed(1))}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push({ uid: m.uid, body: m.body });
  }
  const rank = (x: { uid: number; body: string }) => {
    const mp = mech[pid.get(x.uid) ?? ""];
    return (x.body === "main" ? 0 : 2) + (mp?.input === "crank" ? -1 : 0);
  };
  const inKey = plan.input ? `${plan.input.uid}:${plan.input.body}` : "";
  for (const members of groups.values()) {
    for (const x of members) drivable.add(x.uid);
    const rep = members.find((x) => `${x.uid}:${x.body}` === inKey) ?? [...members].sort((a, b) => rank(a) - rank(b) || a.uid - b.uid)[0];
    choices.push({ value: rep.body === "main" ? `${rep.uid}` : `${rep.uid}:${rep.body}`, label: name(rep.uid, rep.body) });
  }
  for (const n of plan.notes) if (n.kind === "undriven") for (const u of n.uids) if (!drivable.has(u)) {
    drivable.add(u);
    choices.push({ value: `${u}`, label: `${name(u, "main")} (not driven now)` });
  }
  return { choices, drivable };
}

const UNTITLED = "Untitled build";

export type IsolateMode = "hide" | "ghost";

/** the first part of an assembly in tree order */
function toTemplateFirst(tree: Tree, asmId: string): number | undefined {
  return toTemplate(tree, asmId).order[0];
}

let nextUid = 1;
let nextGroup = 1;

/** On touch there is no hover: the first tap on a marker previews, a second tap places.
 *  Pins (which place again and again) keep one tap. */
const TOUCH_PREVIEW = true;

/** a marker the pointer is over (or a tap previewed), tied to what was showing then */
interface MarkerHover {
  key: unknown;
  i: number;
  /** set by a tap: the preview stays until the next tap */
  armed: boolean;
  /** pointer inside the view, CSS px, for the marker label */
  x: number;
  y: number;
  w?: number;
}

export default function Builder3D({ parts, types, library, groups, catalog, initialDoc, shared, mech }: Props) {
  // the builder shows and collides build meshes (print supports removed); before the first load
  // (?printmeshes shows the print files instead: the support check compares the two)
  useMemo(() => {
    if (typeof window === "undefined" || !new URLSearchParams(window.location.search).has("printmeshes")) registerBuildMeshes(parts);
  }, [parts]);
  const mechAll = mech ?? NO_MECH;
  const holder = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<BuildScene | null>(null);
  const [placed, setPlaced] = useState<Placed[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [adjust, setAdjust] = useState<Adjust | null>(null);
  const [colliding, setColliding] = useState<[number, number][]>([]);
  const [noticeState, setNoticeState] = useState<{ text: string; action?: { label: string; run: () => void } } | null>(null);
  const notice = noticeState?.text ?? null;
  const setNotice = (text: string | null, action?: { label: string; run: () => void }) => setNoticeState(text ? { text, action } : null);
  const [showAll, setShowAll] = useState(false);
  const [tab, setTab] = useState(LIBRARY_TAB);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [look, setLook] = useState<Record<number, Look>>({});
  /** set the look of these parts; "solid" just drops the entry */
  const applyLook = (uids: number[], lk: Look) =>
    setLook((cur) => {
      const next = { ...cur };
      for (const u of uids) {
        if (lk === "solid") delete next[u];
        else next[u] = lk;
      }
      return next;
    });
  // ---- isolate: the selection stays, every other part is hidden or made see-through; exit
  // puts back exactly the looks there were before (not everything Shown)
  const [isolate, setIsolate] = useState<{ mode: IsolateMode; uids: number[]; prev: Record<number, Look> } | null>(null);
  /** the selected parts are shown (even if they were hidden before), every other part takes the mode */
  const isolateLooks = (uids: number[], mode: IsolateMode, all: number[]) => {
    const keep = new Set(uids);
    const next: Record<number, Look> = {};
    for (const u of all) if (!keep.has(u)) next[u] = mode === "hide" ? "hidden" : "ghost";
    return next;
  };
  // read through refs, so the test hook and key handler never act on a stale render
  const isolateRef = useRef(isolate);
  const lookRef = useRef(look);
  useLayoutEffect(() => {
    isolateRef.current = isolate;
    lookRef.current = look;
  });
  const startIsolate = (mode: IsolateMode, uids: number[] = selected) => {
    const all = placedRef.current.map((p) => p.uid);
    if (!uids.length) return;
    const prev = isolateRef.current ? isolateRef.current.prev : lookRef.current;
    const next = { mode, uids: [...uids], prev };
    isolateRef.current = next;
    setIsolate(next);
    setLook(isolateLooks(uids, mode, all));
  };
  const exitIsolate = () => {
    const cur = isolateRef.current;
    if (!cur) return;
    isolateRef.current = null;
    setLook(cur.prev);
    setIsolate(null);
  };
  /** the shared look of these parts, or null when they differ */
  const lookOf = (uids: number[]): Look | null => {
    const set = new Set(uids.map((u) => look[u] ?? "solid"));
    return set.size === 1 ? [...set][0] : null;
  };
  const loaded = useRef(new Map<string, Loaded>());
  const [geoTick, bump] = useState(0);
  // how far apart faces sit in the official modules (a stage cover 0.5 mm off a fan cage), learned
  // from their scenes once: a face placed on a face keeps that spacing
  useState(() => {
    setFaceGaps(
      learnFaceGaps(
        library
          .filter((e) => e.tier === "module")
          .map((e) => ({
            derived: !!e.derived,
            placed: e.doc.parts.flatMap((d, i): Placed[] => {
              const tp = parts[d.p];
              return tp?.file && !d.c ? [{ uid: i + 1, partId: d.p, file: tp.file, matrix: matrixFromRowMajor(rowMajor(d.m)), group: 1, connectors: tp.connectors }] : [];
            }),
          })),
      ),
    );
    return 0;
  });
  const placedRef = useRef(placed);

  // ---- assembly tree: hierarchy only, beside the flat parts (lib/tree)
  const [treeState, setTreeState] = useState<Tree>(emptyTree);
  const treeRef = useRef(treeState);
  const pendingRef = useRef(pending);
  // handlers and the per-frame hover read the latest state through these
  useLayoutEffect(() => {
    placedRef.current = placed;
    pendingRef.current = pending;
    treeRef.current = treeState;
  });
  const tree = useMemo(() => reconcile(treeState, placed.map((p) => p.uid)), [treeState, placed]);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [listView, setListView] = useState<"tree" | "totals">("tree");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [scrollTick, setScrollTick] = useState(0);
  const lastRowKey = useRef<string | null>(null);
  /** uids in the build, counting parts lifted out while they are being moved */
  const liveUids = () => [...placedRef.current.map((p) => p.uid), ...(pendingRef.current?.stash?.map((p) => p.uid) ?? [])];
  const updateTree = (fn: (t: Tree) => Tree): Tree => {
    const nt = fn(reconcile(treeRef.current, liveUids()));
    treeRef.current = nt;
    setTreeState(nt);
    return nt;
  };
  const openKeys = (keys: string[]) =>
    setOpen((cur) => {
      const next = new Set(cur);
      for (const k of keys) next.add(k);
      return next;
    });
  /** a ready-made group becomes an assembly, open, at the top level, with its own inner tree */
  const addAssembly = (uids: number[], name: string, src?: string, tpl?: TplNode[], tplU?: number[]) => {
    const byU = tpl && tplU ? uidsByU(tplU.map((u) => ({ u })), uids) : uids;
    const nt = updateTree((t) => insertTemplate(t, tpl && tplU ? tpl : uids.map((_, k) => k + 1), byU, name, src));
    const last = nt.root[nt.root.length - 1];
    if (last && "asm" in last) openKeys([`a:${last.asm}`]);
  };

  // ---- hover: parts lit from the list or the view, and the marker under the pointer
  const [hoverState, setHoverState] = useState<{ on: Placed[]; uids: number[]; row: string | null }>({ on: [], uids: [], row: null });
  const hover = useMemo(() => (hoverState.on === placed ? hoverState.uids : []), [hoverState, placed]);
  const hoverRow = hoverState.on === placed ? hoverState.row : null;
  const setHover = (uids: number[] | null, row: string | null = null) =>
    setHoverState((cur) => {
      const u = uids ?? [];
      if (cur.on === placedRef.current && cur.row === row && cur.uids.length === u.length && cur.uids.every((x, i) => x === u[i])) return cur;
      return { on: placedRef.current, uids: u, row };
    });
  const [mh, setMh] = useState<MarkerHover | null>(null);

  const mates = useMemo(() => findMates(placed, types), [placed, types]);

  // ---- scene lifetime
  useEffect(() => {
    const s = new BuildScene(holder.current!);
    sceneRef.current = s;
    return () => {
      s.dispose();
      sceneRef.current = null;
    };
  }, []);

  // ---- keep meshes in step with the build
  const fitNext = useRef(true);
  useEffect(() => {
    let alive = true;
    const s = sceneRef.current;
    if (!s) return;
    s.removeMissing(new Set(placed.map((p) => p.uid)));
    Promise.all(
      placed.map(async (p) => {
        const key = geoKey(p);
        let l = loaded.current.get(key);
        if (!l) {
          l = await loadGeometry(p);
          loaded.current.set(key, l);
        }
        return [p, l] as const;
      }),
    )
      .then((list) => {
        if (!alive || !sceneRef.current) return;
        for (const [p, l] of list) s.setPart(p, l, parts[p.partId]?.color ?? "#9ea2aa");
        s.setFloor(list.reduce((z, [p, l]) => Math.min(z, l.solid.box.clone().applyMatrix4(p.matrix).min.z), Infinity));
        if (fitNext.current && list.length) {
          fitNext.current = false;
          s.fit();
        }
        bump((n) => n + 1);
      })
      .catch(() => alive && setNotice("A part file could not be loaded."));
    return () => {
      alive = false;
    };
  }, [placed, parts]);

  // ---- collision check, only for what changed
  const lastPose = useRef(new Map<number, string>());
  const hitPairs = useRef(new Map<string, [number, number]>());
  useEffect(() => {
    let alive = true;
    const run = async () => {
      const bodies: Body[] = [];
      for (const p of placed) {
        const l = await loadGeometry(p);
        bodies.push({ part: p, solid: l.solid });
      }
      if (!alive) return;
      const pose = new Map<number, string>();
      const changed = new Set<number>();
      for (const p of placed) {
        const sig = geoKey(p) + "|" + p.matrix.elements.map((e) => e.toFixed(3)).join(",");
        pose.set(p.uid, sig);
        if (lastPose.current.get(p.uid) !== sig) changed.add(p.uid);
      }
      for (const [k, [a, b]] of hitPairs.current) {
        if (!pose.has(a) || !pose.has(b) || changed.has(a) || changed.has(b)) hitPairs.current.delete(k);
      }
      lastPose.current = pose;
      if (changed.size) {
        setChecking(true);
        await new Promise((r) => setTimeout(r, 0));
        if (!alive) return;
        const loose = new Set(placed.filter((p) => p.custom || p.modified).map((p) => p.uid));
        for (const [a, b] of findCollisions(bodies, types, changed, loose)) hitPairs.current.set(`${a}-${b}`, [a, b]);
      }
      if (!alive) return;
      setChecking(false);
      setColliding([...hitPairs.current.values()]);
    };
    run().catch(() => setChecking(false));
    return () => {
      alive = false;
    };
  }, [placed, types]);

  const collidingSet = useMemo(() => new Set(colliding.flat()), [colliding]);

  // ---- running the build (lib/kin): the plan follows the build; the scene animates it without
  // React state per frame; any edit stops it and puts every part back
  const [runPick, setRunPick] = useState<RunPick | null>(null);
  const [runDir, setRunDir] = useState(1);
  const [runHold, setRunHold] = useState<string[]>([]);
  const [runActive, setRunActive] = useState(false);
  const [runPlaying, setRunPlaying] = useState(false);
  const [runRpm, setRunRpm] = useState(12);
  /** the speed slider's top speed */
  const [runMax, setRunMax] = useState(60);
  const setMaxRpm = (m: number) => {
    if (!Number.isFinite(m)) return;
    const max = Math.round(Math.min(100000, Math.max(2, m)));
    setRunMax(max);
    setRunRpm((r) => Math.min(r, max));
  };
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const runOpts = useMemo((): RunOpts => ({ run: runPick ?? undefined, hold: runHold.length ? runHold : undefined }), [runPick, runHold]);
  const plan = useMemo(() => (placed.length ? planRun(placed, mechAll, types, runOpts) : null), [placed, mechAll, types, runOpts]);
  const runSel = useMemo(() => runChoices(plan, placed, parts, mechAll), [plan, placed, parts, mechAll]);
  const ends = useMemo(() => runEnds(plan, placed, parts, mechAll), [plan, placed, parts, mechAll]);
  const stopRun = () => {
    setRunActive(false);
    setRunPlaying(false);
  };
  // an edit (any change to the parts) or picking something to place stops the run
  const runPlacedRef = useRef(placed);
  useEffect(() => {
    if (runPlacedRef.current === placed) return;
    runPlacedRef.current = placed;
    stopRun();
    if (!placed.length) {
      setRunPick(null);
      setRunDir(1);
      setRunHold([]);
    }
  }, [placed]);
  useEffect(() => {
    if (pending) stopRun();
  }, [pending]);
  const runShown = useRef<RunPlan | null>(null);
  useEffect(() => {
    const s = sceneRef.current;
    if (!s) return;
    if (!runActive || !plan?.ok) {
      if (s.running) s.setRun(null);
      runShown.current = null;
      return;
    }
    // (re)build the body meshes when the plan changed, or when meshes were rebuilt under it
    if (runShown.current !== plan || !s.running) {
      runShown.current = plan;
      s.setRun(plan, (uid) => {
        const p = placedRef.current.find((x) => x.uid === uid);
        const l = p && loaded.current.get(geoKey(p));
        return l ? { loaded: l, mech: mechAll[p.partId] } : undefined;
      });
    }
    s.setRunSpeed(runRpm, runDir);
    s.setRunPlaying(runPlaying);
  }, [runActive, plan, runRpm, runDir, runPlaying, geoTick, mechAll]);
  const runInputValue = plan?.input ? (plan.input.body === "main" ? `${plan.input.uid}` : `${plan.input.uid}:${plan.input.body}`) : "";
  const pickRunInput = (value: string) => {
    const [u, b] = value.split(":");
    setRunPick({ uid: Number(u), body: b });
    setRunDir(1);
  };
  /** what a save writes: only once an input was picked (or came with the build), or reversed */
  const runMeta = useMemo(() => {
    if (!runPick && runDir === 1) return null;
    const uid = runPick?.uid ?? plan?.input?.uid;
    if (uid === undefined) return null;
    const body = runPick ? runPick.body : plan?.input?.body === "main" ? undefined : plan?.input?.body;
    const w0 = runPick?.w ?? plan?.w;
    return { uid, body, w: w0 && runDir === -1 ? w0.map((x) => -x) : w0 };
  }, [runPick, runDir, plan]);
  /** a hint that arrives with an assembly placed into an empty build */
  const adoptRun = useRef<{ run: NonNullable<BuildDoc["run"]>; us: number[] } | null>(null);
  const runSummary = (pl: RunPlan | null) =>
    pl && {
      ok: pl.ok,
      reason: pl.reason ?? null,
      message: pl.message ?? null,
      conflict: pl.conflict ?? null,
      input: pl.input ?? null,
      w: pl.w ?? null,
      ratio: pl.ratio ?? null,
      notes: pl.notes,
      parts: Object.entries(pl.rates).map(([key, r]) => {
        const [u, body] = key.split(":");
        const uid = Number(u);
        return {
          uid,
          partId: placedRef.current.find((x) => x.uid === uid)?.partId ?? null,
          body,
          rate: r.d === "1" ? r.n : `${r.n}/${r.d}`,
          rateNum: Number(r.n) / Number(r.d),
          steps: pl.motions.find((m) => m.key === key)?.steps ?? [],
        };
      }),
    };

  useEffect(() => {
    // during an add preview the rest of the build is plain see-through: no selection tint and no
    // pointer hover (the pointer is on the button), so the solid parts being previewed stand out
    sceneRef.current?.paint(new Set(addPreview ? [] : selected), collidingSet, shownLook, new Set(addPreview ? [] : hover));
  });

  // ---- markers
  const markerList = useMemo((): { pos: THREE.Vector3; type: string; label?: string }[] => {
    if (pending) return pending.cands.map((c) => ({ pos: c.target.pos, type: c.target.def.type }));
    if (showAll) {
      const kind = (g: string, t: string) => (t.endsWith("pattern") ? "" : g === "female" ? " socket" : g === "male" ? " end" : "");
      return placed.flatMap((p) =>
        worldConnectors(p)
          .filter((w) => !mates.used.has(connKey(w.owner, w.def.id)))
          .map((w) => ({ pos: w.pos, type: w.def.type, label: `${types[w.def.type]?.name ?? w.def.type}${kind(w.def.gender, w.def.type)} on ${p.partId}` })),
      );
    }
    return [];
  }, [pending, showAll, placed, mates, types]);
  /** the marker under the pointer now, if it still belongs to what is showing */
  const markerKey = pending ?? markerList;
  const hoverMarker = mh && mh.key === markerKey && mh.i < markerList.length ? mh.i : null;
  const armed = hoverMarker !== null && !!mh?.armed;
  useEffect(() => {
    sceneRef.current?.setMarkers(markerList);
  }, [markerList]);

  // ---- does a placement run into the build? (the loaded parts' solids; null until they load)
  const clashWith = (cur: Placed[]): Clash => (made, first) => {
    const bodies: Body[] = [];
    for (const p of [...cur, ...made]) {
      const l = loaded.current.get(geoKey(p));
      if (!l) return null;
      bodies.push({ part: p, solid: l.solid });
    }
    const loose = new Set(cur.filter((p) => p.custom || p.modified).map((p) => p.uid));
    return findCollisions(bodies, types, new Set(made.map((m) => m.uid)), loose, first ? 1 : Infinity).length;
  };

  // ---- where a click on a marker puts the item: worked out once per marker, shared by hover and click
  const fitCache = useRef<{ pending: Pending | null; placed: Placed[]; fits: Map<number, Fit | null> }>({ pending: null, placed: [], fits: new Map() });
  const fitFor = (i: number): Fit | null => {
    const p = pendingRef.current;
    const cur = placedRef.current;
    const c = fitCache.current;
    if (c.pending !== p || c.placed !== cur) fitCache.current = { pending: p, placed: cur, fits: new Map() };
    const fits = fitCache.current.fits;
    if (!p || !p.cands[i]) return null;
    const had = fits.get(i);
    // a fit worked out before the geometry loaded is worked out again once it has
    if (!fits.has(i) || (had && had.clash === null)) fits.set(i, bestFit(cur, p.item, p.cands[i], types, 12, clashWith(cur)));
    return fits.get(i)!;
  };

  // ---- spots: once the item's geometry is in, a spot where every placement runs into the build
  // is taken off the list, as long as another spot fits cleanly
  useEffect(() => {
    if (!pending || pending.vetted) return;
    const p0 = pending;
    let alive = true;
    (async () => {
      const cur = placedRef.current;
      const need = [...p0.item.parts, ...cur];
      await Promise.all(
        need.map(async (q) => {
          const key = geoKey(q);
          if (!loaded.current.has(key)) loaded.current.set(key, await loadGeometry(q));
        }),
      ).catch(() => {});
      if (!alive || pendingRef.current !== p0 || placedRef.current !== cur) return;
      // worked through a few spots at a time, so the page stays responsive on a long list
      const fits: (Fit | null)[] = [];
      if (vets(p0.cands.length, p0.item.parts.length)) {
        let t = performance.now();
        for (const c of p0.cands) {
          fits.push(bestFit(cur, p0.item, c, types, 12, clashWith(cur)));
          if (performance.now() - t > 40) {
            await new Promise((r) => setTimeout(r, 0));
            if (!alive || pendingRef.current !== p0 || placedRef.current !== cur) return;
            t = performance.now();
          }
        }
      }
      const keep = fits.map((f, i) => (f && (f.clash === 0 || f.clash === null) ? i : -1)).filter((i) => i >= 0);
      const cands = keep.length && keep.length < p0.cands.length ? keep.map((i) => p0.cands[i]) : p0.cands;
      const next: Pending = { ...p0, cands, vetted: true };
      fitCache.current = { pending: next, placed: cur, fits: new Map(fits.length ? (cands === p0.cands ? fits.map((f, i) => [i, f] as const) : keep.map((i, k) => [k, fits[i]] as const)) : []) };
      if (cands !== p0.cands) setMh(null);
      setPending(next);
    })();
    return () => {
      alive = false;
    };
  }, [pending, types]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- the ghost: a see-through copy of the item exactly where a click would put it
  const previewRef = useRef<{ partId: string; m: number[] }[] | null>(null);
  useEffect(() => {
    const s = sceneRef.current;
    if (!s) return;
    s.setActiveMarker(hoverMarker);
    const fit = pending && hoverMarker !== null ? fitFor(hoverMarker) : null;
    if (!pending || !fit) {
      s.setPreview(null);
      previewRef.current = null;
      return;
    }
    const items: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4; color: string }[] = [];
    pending.item.parts.forEach((p, k) => {
      const l = loaded.current.get(geoKey(p));
      // still loading: skipped now, drawn when it arrives (the load bumps a render)
      if (l) items.push({ geometry: l.geometry, matrix: fit.matrices[k], color: parts[p.partId]?.color ?? "#9ea2aa" });
    });
    s.setPreview(items);
    previewRef.current = pending.item.parts.map((p, k) => ({ partId: p.partId, m: fit.matrices[k].elements.map((e) => Math.round(e * 1000) / 1000) }));
  });
  void geoTick;

  /** fetch the item's geometry now, so the ghost can show on the first hover */
  const preload = (ps: { file: string; custom?: CustomShaft }[]) => {
    for (const p of ps) {
      const key = geoKey(p);
      if (loaded.current.has(key)) continue;
      loadGeometry(p)
        .then((l) => {
          loaded.current.set(key, l);
          bump((n) => n + 1);
        })
        .catch(() => {});
    }
  };

  // ---- placing
  const partOf = useCallback(
    (id: string): PendingPart | null => {
      const p = parts[id];
      if (!p?.file) return null;
      return { partId: id, file: p.file, local: new THREE.Matrix4(), connectors: p.connectors };
    },
    [parts],
  );

  const place = useCallback((item: PendingItem, frame: THREE.Matrix4, reuse?: number[]): Placed[] => {
    const group = item.parts.length > 1 ? nextGroup++ : null;
    return item.parts.map((p, i) => ({
      uid: p.uid ?? reuse?.[i] ?? nextUid++,
      partId: p.partId,
      file: p.file,
      matrix: frame.clone().multiply(p.local),
      group: p.uid !== undefined ? (p.group ?? null) : group,
      groupName: p.uid !== undefined ? p.groupName : item.groupName,
      connectors: p.connectors,
      custom: p.custom,
      spin: p.spin,
    }));
  }, []);

  const begin = useCallback(
    (item: PendingItem, sticky = false, src?: string, tpl?: TplNode[], tplU?: number[]) => {
      setAdjust(null);
      setNotice(null);
      preload(item.parts);
      const cur = placedRef.current;
      const adopt = adoptRun.current;
      adoptRun.current = null;
      if (!cur.length) {
        // first part: rest it on the ground plane, centred on the origin
        const box = new THREE.Box3();
        for (const p of item.parts) {
          const bb = parts[p.partId]?.bbox;
          if (bb) box.union(new THREE.Box3(new THREE.Vector3(...bb[0]), new THREE.Vector3(...bb[1])).applyMatrix4(p.local));
        }
        const frame = new THREE.Matrix4();
        if (!box.isEmpty()) frame.makeTranslation(-(box.min.x + box.max.x) / 2, -(box.min.y + box.max.y) / 2, -box.min.z);
        const made = place(item, frame);
        if (made.length > 1) addAssembly(made.map((m) => m.uid), item.groupName ?? item.label, src, tpl, tplU);
        // an assembly placed into an empty build brings its run setting, its direction turned with it
        const k = adopt ? adopt.us.indexOf(adopt.run.i) : -1;
        if (adopt && k >= 0 && made[k]) {
          const w = adopt.run.w && new THREE.Vector3(...adopt.run.w).transformDirection(frame).toArray();
          setRunPick({ uid: made[k].uid, body: adopt.run.b, w });
        } else setRunPick(null);
        setRunDir(1);
        fitNext.current = true;
        setPlaced(made);
        setSelected(made.map((m) => m.uid));
        setPending(null);
        return;
      }
      if (!item.conns.length) {
        setNotice("No connectors were found on this part yet, so it cannot be attached.");
        setPending(null);
        return;
      }
      const fm = findMates(cur, types);
      const cands = candidates(cur, fm.used, item, types, fm.taken);
      if (!cands.length) {
        setNotice(`Nothing free in the build fits ${item.label}.`);
        setPending(null);
        return;
      }
      setSelected([]);
      setPending({ item, cands, sticky, src, tpl, tplU });
    },
    [place, types, parts], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const pickTray = (id: string) => {
    const p = partOf(id);
    if (!p) return;
    const pin = isPinPart(p.connectors);
    begin(makeItem(id, [p], types), pin);
  };

  /** a library entry (or one of My assemblies) becomes the item to place, its tree with it */
  const pickAssembly = async (e: LibEntry) => {
    const { list, skipped } = await docParts(e.doc, parts);
    if (!list.length) {
      setNotice(skippedNotice(skipped, e.doc.name) ?? `${e.doc.name} has no parts.`);
      return;
    }
    const item = makeItem(e.doc.name, list.map((x) => x.part), types, e.doc.name);
    adoptRun.current = e.doc.run ? { run: e.doc.run, us: list.map((x) => x.u) } : null;
    begin(item, false, e.tier === "mine" ? undefined : e.id, e.doc.tree, list.map((x) => x.u));
    const miss = skippedNotice(skipped, e.doc.name);
    if (miss) setNotice(miss);
  };

  const clickMarker = (i: number) => {
    if (!pending) return;
    const cand = pending.cands[i];
    // the fit that joins the most connectors (a shaft that also lands in its socket beats a
    // bare face-to-face fit), the same one the ghost showed; Rotate and Other connector step through the rest
    const fit = fitFor(i);
    if (!fit) return;
    const cur = placedRef.current;
    const fresh = pending.item.parts[0].uid === undefined;
    const uids = pending.item.parts.map((q) => q.uid ?? nextUid++);
    const item = { ...pending.item, parts: pending.item.parts.map((q, k) => ({ ...q, uid: uids[k] })) };
    const group = pending.item.parts.length > 1 && fresh ? nextGroup++ : null;
    const made0 = place(item, fit.frame).map((m, k) =>
      pending.item.parts[k].uid === undefined ? { ...m, group, groupName: pending.item.groupName } : m,
    );
    const next = settleSpin([...cur, ...made0], new Set(uids));
    const made = next.filter((m) => uids.includes(m.uid));
    if (fresh && uids.length > 1) addAssembly(uids, pending.item.groupName ?? pending.item.label, pending.src, pending.tpl, pending.tplU);
    setMh(null);
    setPlaced(next);
    setSelected(made.map((m) => m.uid));
    // Other connector steps through the item connectors that fit without running into the build
    // (all of them when none does), starting at the one placed
    let adjCand = cand;
    let which = fit.which;
    if (fit.clean?.length && fit.clean.length < cand.conns.length) {
      adjCand = { ...cand, conns: fit.clean.map((w) => cand.conns[w]) };
      which = Math.max(0, fit.clean.indexOf(fit.which));
    }
    setAdjust({ target: cand.target, cand: adjCand, item: pending.item, which, rot: fit.rot, uids });
    if (pending.sticky && !pending.stash) {
      const again = makeItem(pending.item.label, pending.item.parts, types, pending.item.groupName);
      const fm = findMates(next, types);
      const cands = candidates(next, fm.used, again, types, fm.taken);
      setPending(cands.length ? { item: again, cands, sticky: true, src: pending.src } : null);
    } else {
      setPending(null);
    }
  };

  // the turns R steps through: where the hole patterns line up, when they can (placeOptions)
  const optsFor = (a: Adjust, which: number) => {
    const mine = new Set(a.uids);
    return placeOptions(placedRef.current.filter((p) => !mine.has(p.uid)), a.item, a.cand, which, types);
  };
  const reAdjust = (which: number, rot: number) => {
    if (!adjust) return;
    const opts = optsFor(adjust, which).frames;
    if (!opts.length) return;
    const frame = opts[rot % opts.length];
    const moved = place(
      { ...adjust.item, parts: adjust.item.parts.map((p, i) => ({ ...p, uid: adjust.uids[i] })) },
      frame,
    );
    const byUid = new Map(moved.map((m) => [m.uid, m]));
    setPlaced((cur) =>
      settleSpin(
        cur.map((p) => (byUid.has(p.uid) ? { ...p, matrix: byUid.get(p.uid)!.matrix } : p)),
        new Set(adjust.uids),
      ),
    );
    setAdjust({ ...adjust, which: which % adjust.cand.conns.length, rot: rot % opts.length });
  };

  const adjustInfo = useMemo(() => {
    if (!adjust) return null;
    const mine = new Set(adjust.uids);
    const po = placeOptions(placed.filter((p) => !mine.has(p.uid)), adjust.item, adjust.cand, adjust.which, types);
    return { turns: po.frames.length, ends: adjust.cand.conns.length, align: po.align };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adjust, types, placed.length]);

  // pins the joint just made still needs: matched holes between the placed item and the rest
  const jointPins = useMemo(() => {
    if (!adjust) return [];
    const mine = new Set(adjust.uids);
    if (!placed.some((p) => mine.has(p.uid))) return [];
    const pairs = mates.pairs.filter((m) => m.points && mine.has(m.a.owner) !== mine.has(m.b.owner));
    return missingPins(placed, pairs, mates.used);
  }, [adjust, placed, mates]);
  /** The pins a list of open holes takes, each given a uid by `uid`. Add pins places exactly these,
   *  and its hover preview draws exactly these (with throwaway uids), so the two cannot drift. */
  const pinsFor = (list: ReturnType<typeof missingPins>, uid: () => number): Placed[] => {
    const made: Placed[] = [];
    for (const m of list) {
      const pinId = types[`${m.type}-pattern`]?.pin;
      const pp = pinId ? partOf(pinId) : null;
      const end = pp?.connectors.find((c) => c.type === m.type && c.gender === "male");
      if (!pp || !end) continue;
      const opts = mateOptions(m.socket, end, types, "pin");
      if (opts.length) made.push({ uid: uid(), partId: pp.partId, file: pp.file, matrix: opts[0], group: null, connectors: pp.connectors });
    }
    return made;
  };

  // a drive shaft the joint just made could take: open shaft sockets facing each other across it
  const jointShaft = useMemo(() => {
    if (!adjust) return null;
    const mine = new Set(adjust.uids);
    if (!placed.some((p) => mine.has(p.uid))) return null;
    return suggestShaft(placed, mine, types, (id) => {
      const tp = parts[id];
      return tp?.file ? { file: tp.file, bbox: tp.bbox, connectors: tp.connectors } : undefined;
    });
  }, [adjust, placed, types, parts]);
  /** the shaft a suggestion places: Add drive shaft and its hover preview both use this */
  const shaftFor = (sh: NonNullable<typeof jointShaft>, uid: number): Placed => ({
    uid,
    partId: sh.partId,
    file: sh.file,
    matrix: sh.matrix,
    group: null,
    connectors: sh.connectors,
    custom: sh.custom,
  });
  const addShaft = async () => {
    const sh = jointShaft;
    if (!sh) return;
    setAddHover(null);
    setBusy(true);
    try {
      const l = await loadGeometry({ file: sh.file, custom: sh.custom });
      loaded.current.set(geoKey({ file: sh.file, custom: sh.custom }), l);
      const shaft = shaftFor(sh, nextUid++);
      // a part that turns freely on the axis (a fan prop) settles onto the shaft's keyed end
      setPlaced((cur) => settleSpin([...cur, shaft], new Set([shaft.uid])));
    } finally {
      setBusy(false);
    }
  };

  // where the alignment controls sit: just right of the placed item on screen, and always above the
  // controls along the bottom of the view (the run bar, the isolate bar), whose height varies
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const alignRef = useRef<HTMLDivElement>(null);
  const [overlayH, setOverlayH] = useState({ bottom: 0, align: 0 });
  // measured after every render (both heights change with what the bars show); the guard ends it
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const bottom = Math.round(bottomRef.current?.offsetHeight ?? 0), align = Math.round(alignRef.current?.offsetHeight ?? 0);
    if (bottom !== overlayH.bottom || align !== overlayH.align) setOverlayH({ bottom, align });
  });
  const showAlign = !!adjust && !!adjustInfo && !pending && (adjustInfo.align !== "n/a" || jointPins.length > 0 || !!jointShaft);
  const anchorUids = showAlign ? adjust!.uids.join(",") : "";
  useEffect(() => {
    const s = sceneRef.current;
    if (!s) return;
    if (!anchorUids) {
      s.setAnchor(null);
      setAnchor(null);
      return;
    }
    s.setAnchor(anchorUids.split(",").map(Number), setAnchor);
    return () => s.setAnchor(null);
  }, [anchorUids]);

  // ---- Add pins / Add drive shaft preview: while the pointer (or keyboard focus) is on one of those
  // buttons, what a click would add is drawn solid where it would go and every part in the build
  // goes see-through. Only the looks passed to the scene change, never `look` itself, so leaving
  // puts back exactly what was there (an isolate, hidden parts). Tied to the build it was made on:
  // any change to the parts (the click itself) ends it.
  const [addHover, setAddHover] = useState<{ kind: "pins" | "shaft"; on: Placed[] } | null>(null);
  const addPreview = useMemo((): { kind: "pins" | "shaft"; parts: Placed[] } | null => {
    if (!addHover || addHover.on !== placed || !showAlign) return null;
    let u = 0;
    const throwaway = () => --u; // negative: never a real uid
    const made = addHover.kind === "pins" ? pinsFor(jointPins, throwaway) : jointShaft ? [shaftFor(jointShaft, throwaway())] : [];
    return made.length ? { kind: addHover.kind, parts: made } : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addHover, placed, showAlign, jointPins, jointShaft]);
  // fetch what the buttons would add as soon as they show, so the preview is there on the first hover
  useEffect(() => {
    if (!showAlign) return;
    preload([...pinsFor(jointPins, () => 0), ...(jointShaft ? [shaftFor(jointShaft, 0)] : [])]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showAlign, jointPins, jointShaft]);
  const addPreviewRef = useRef<{ kind: "pins" | "shaft"; parts: { partId: string; custom: number | null; m: number[] }[]; drawn: number } | null>(null);
  useEffect(() => {
    const s = sceneRef.current;
    if (!s) return;
    if (!addPreview) {
      s.setAddPreview(null);
      addPreviewRef.current = null;
      return;
    }
    const items: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4; color: string }[] = [];
    for (const p of addPreview.parts) {
      const l = loaded.current.get(geoKey(p));
      // still loading: drawn when it arrives (the load bumps a render)
      if (l) items.push({ geometry: l.geometry, matrix: p.matrix, color: parts[p.partId]?.color ?? "#9ea2aa" });
    }
    s.setAddPreview(items);
    addPreviewRef.current = {
      kind: addPreview.kind,
      parts: addPreview.parts.map((p) => ({ partId: p.partId, custom: p.custom?.length ?? null, m: p.matrix.elements.map((e) => Math.round(e * 1000) / 1000) })),
      drawn: items.length,
    };
  });
  /** the looks the scene draws: during an add preview every shown part goes see-through (hidden stay hidden) */
  const shownLook = useMemo(() => {
    if (!addPreview) return look;
    const next: Record<number, Look> = {};
    for (const p of placed) next[p.uid] = look[p.uid] === "hidden" ? "hidden" : "ghost";
    return next;
  }, [addPreview, look, placed]);
  /** pointer enter / leave and keyboard focus / blur on an Add button; touch (no hover) just adds */
  const focusFromPointer = useRef(0);
  const addHoverProps = (kind: "pins" | "shaft") => ({
    onPointerEnter: (e: { pointerType: string }) => {
      if (e.pointerType !== "touch") setAddHover({ kind, on: placedRef.current });
    },
    onPointerLeave: () => setAddHover((cur) => (cur?.kind === kind ? null : cur)),
    onPointerDown: () => (focusFromPointer.current = performance.now()),
    onFocus: () => {
      // focus that a tap or click brings is not keyboard focus
      if (performance.now() - focusFromPointer.current > 600) setAddHover({ kind, on: placedRef.current });
    },
    onBlur: () => setAddHover((cur) => (cur?.kind === kind ? null : cur)),
  });

  // ---- selection helpers
  const selParts = useMemo(() => placed.filter((p) => selected.includes(p.uid)), [placed, selected]);
  const single = selParts.length === 1 ? selParts[0] : null;

  const clickPart = (uid: number, toggle = false) => {
    const p = placedRef.current.find((x) => x.uid === uid);
    if (!p) return;
    setAdjust((a) => (a && a.uids.includes(uid) ? a : null));
    // drill-down: the outermost assembly, then one level inward per click, then the part alone
    if (toggle) setSelected((cur) => (cur.includes(uid) ? cur.filter((u) => u !== uid) : [...cur, uid]));
    else setSelected((cur) => clickTarget(tree, uid, cur));
    setScrollTick((n) => n + 1);
  };

  /** Delete parts, and with them any pin the delete leaves held at neither end (lib/build3d
   *  loosePins); one change to the build, with a short note when pins went too. */
  const deleteParts = (uids: number[]) => {
    const gone = new Set(uids);
    const cur = placedRef.current;
    const rest = cur.filter((p) => !gone.has(p.uid));
    const loose = new Set(loosePins(cur, rest, types));
    for (const u of loose) gone.add(u);
    setPlaced(cur.filter((p) => !gone.has(p.uid)));
    setSelected((sel) => sel.filter((u) => !gone.has(u)));
    setAdjust(null);
    if (loose.size) setNotice(`Also removed ${loose.size} loose ${loose.size === 1 ? "pin" : "pins"}.`);
  };
  const remove = () => {
    if (!selected.length) return;
    deleteParts(selected);
  };

  const startMove = () => {
    if (!selParts.length) return;
    const rest = placed.filter((p) => !selected.includes(p.uid));
    if (!rest.length) {
      setNotice("There is nothing else in the build to attach this to.");
      return;
    }
    const inv = selParts[0].matrix.clone().invert();
    const asm = exactAsm(tree, selected);
    preload(selParts);
    const item = makeItem(
      selParts.length > 1 ? (asm ? tree.asms[asm].name : (selParts[0].groupName ?? "group")) : selParts[0].partId,
      selParts.map((p) => ({
        partId: p.partId,
        file: p.file,
        local: inv.clone().multiply(p.matrix),
        connectors: p.connectors,
        custom: p.custom,
        spin: p.spin,
        uid: p.uid,
        group: p.group,
        groupName: p.groupName,
      })),
      types,
    );
    const fmRest = findMates(rest, types);
    const cands = candidates(rest, fmRest.used, item, types, fmRest.taken);
    if (!cands.length) {
      setNotice("Nothing free in the build fits this selection.");
      return;
    }
    setAdjust(null);
    setPlaced(rest);
    setPending({ item, cands, stash: selParts, sticky: false });
    setSelected([]);
  };

  const cancelPending = useCallback(() => {
    const p = pendingRef.current;
    if (!p) return;
    if (p.stash) {
      const back = p.stash;
      setPlaced((cur) => [...cur.filter((c) => !back.some((b) => b.uid === c.uid)), ...back]);
    }
    setMh(null);
    setPending(null);
  }, []);

  // ---- swap a part for another of its family
  const swapChoices = useMemo(() => {
    if (!single) return [];
    const fam = familyOf(single.partId);
    return Object.values(parts)
      .filter((p) => p.file && p.id !== single.partId && familyOf(p.id) === fam)
      .map((p) => p.id)
      .sort();
  }, [single, parts]);

  const reseat = (old: Placed, nextId: string, nextConns: ConnectorDef[], centre?: [THREE.Vector3, THREE.Vector3]): THREE.Matrix4 => {
    // keep the part on the connector it is joined by
    const mine = mates.pairs.filter((m) => m.a.owner === old.uid || m.b.owner === old.uid);
    mine.sort((x, y) => Number(y.a.def.stop === "flange") - Number(x.a.def.stop === "flange"));
    for (const m of mine) {
      const me = m.a.owner === old.uid ? m.a : m.b;
      const other = m.a.owner === old.uid ? m.b : m.a;
      const nd = matchingConnector(me.def, nextConns, old.connectors);
      if (!nd) continue;
      const opts = mateOptions(other, nd, types, `${other.partId}:${other.def.id}|${nextId}:${nd.id}`);
      const best = closestTo(opts, old.matrix);
      if (best) return best;
    }
    if (centre) {
      const shift = centre[0].clone().sub(centre[1]);
      return old.matrix.clone().multiply(new THREE.Matrix4().makeTranslation(shift.x, shift.y, shift.z));
    }
    return old.matrix.clone();
  };

  const swapTo = (id: string) => {
    if (!single) return;
    const np = parts[id];
    if (!np?.file) return;
    const mid = (b: number[][]) => new THREE.Vector3((b[0][0] + b[1][0]) / 2, (b[0][1] + b[1][1]) / 2, (b[0][2] + b[1][2]) / 2);
    const centre: [THREE.Vector3, THREE.Vector3] = [mid(parts[single.partId]?.bbox ?? np.bbox), mid(np.bbox)];
    const matrix = reseat(single, id, np.connectors, centre);
    setPlaced((cur) =>
      cur.map((p) =>
        p.uid === single.uid
          ? { ...p, partId: id, file: np.file!, connectors: np.connectors, custom: undefined, matrix, modified: true }
          : p,
      ),
    );
    setAdjust(null);
  };

  // ---- custom-length shaft
  const template = single ? SHAFT_TEMPLATES.find((t) => t.baseId === (single.custom?.baseId ?? single.partId)) : undefined;
  const limits = template ? lengthLimits(template, template.options[0]) : null;
  const [lenText, setLenText] = useState("");
  useEffect(() => {
    setLenText(single && template ? String(single.custom?.length ?? template.length) : "");
  }, [single?.uid, single?.custom?.length, template]); // eslint-disable-line react-hooks/exhaustive-deps

  const applyLength = async (value: number) => {
    if (!single || !template || !limits) return;
    const length = Math.round(Math.min(limits[1], Math.max(limits[0], value)) * 10) / 10;
    const base = parts[template.baseId];
    if (!base) return;
    setBusy(true);
    try {
      const soup = await loadSoup(template.url);
      const custom: CustomShaft | undefined =
        Math.abs(length - template.length) < 0.01
          ? undefined
          : { kind: template.kind, baseId: template.baseId, optionId: template.options[0].id, length };
      const conns = custom ? stretchConnectors(base.connectors, custom, soup) : base.connectors;
      await loadGeometry({ file: base.file!, custom });
      // stay seated on the joined end; the free end moves
      const mine = mates.pairs.filter((m) => m.a.owner === single.uid || m.b.owner === single.uid);
      mine.sort((x, y) => Number(y.a.def.stop === "flange") - Number(x.a.def.stop === "flange"));
      const anchorId = mine.length ? (mine[0].a.owner === single.uid ? mine[0].a.def.id : mine[0].b.def.id) : single.connectors[0]?.id;
      const before = single.connectors.find((c) => c.id === anchorId);
      const after = conns.find((c) => c.id === anchorId);
      let matrix = single.matrix.clone();
      if (before && after) {
        matrix = matrix.multiply(
          new THREE.Matrix4().makeTranslation(before.pos[0] - after.pos[0], before.pos[1] - after.pos[1], before.pos[2] - after.pos[2]),
        );
      }
      setPlaced((cur) =>
        cur.map((p) =>
          p.uid === single.uid ? { ...p, partId: template.baseId, file: base.file!, custom, connectors: conns, matrix, modified: true } : p,
        ),
      );
      setAdjust(null);
    } finally {
      setBusy(false);
    }
  };

  // ---- pins the joined faces still need
  const pinsNeeded = useMemo(() => missingPins(placed, mates.pairs, mates.used), [placed, mates]);
  const addPins = (list: typeof pinsNeeded = pinsNeeded) => {
    setAddHover(null);
    const made = pinsFor(list, () => nextUid++);
    if (made.length) setPlaced((cur) => [...cur, ...made]);
  };

  // ---- parts list and download
  const rows = useMemo(() => {
    const map = new Map<string, { id: string; name: string; qty: number; custom?: CustomShaft; file: string; uids: number[] }>();
    for (const p of placed) {
      const key = p.custom ? `${p.partId}~${p.custom.length}` : p.partId;
      const r = map.get(key);
      if (r) {
        r.qty++;
        r.uids.push(p.uid);
      } else map.set(key, { id: p.partId, name: parts[p.partId]?.name ?? p.partId, qty: 1, custom: p.custom, file: p.file, uids: [p.uid] });
    }
    return [...map.values()].sort((a, b) => a.id.localeCompare(b.id));
  }, [placed, parts]);

  const download = async () => {
    setBusy(true);
    try {
      const files: { name: string; data: Uint8Array }[] = [];
      const lines = ["Gearfinity build", ""];
      for (const r of rows) {
        let name: string, data: Uint8Array;
        if (r.custom) {
          const { t, opt } = shaftTemplate(r.custom);
          const l = await loadGeometry({ file: r.file, custom: r.custom });
          name = shaftFileName(t, opt, r.custom.length);
          data = new Uint8Array(writeStl(l.soup, `Gearfinity ${name}`));
        } else {
          const res = await fetch(r.file);
          if (!res.ok) throw new Error(r.file);
          name = r.file.split("/").pop()!;
          data = new Uint8Array(await res.arrayBuffer());
        }
        files.push({ name: `${r.qty}x_${name}`, data });
        lines.push(`${r.qty} x ${r.id}  ${r.name}${r.custom ? `, custom length ${r.custom.length} mm` : ""}  (${name})`);
      }
      if (pinsNeeded.length) lines.push("", `Joined faces still need ${pinsNeeded.length} pins.`);
      files.push({ name: "parts.txt", data: new TextEncoder().encode(lines.join("\n") + "\n") });
      downloadBlob(makeZip(files), "gearfinity-build.zip", "application/zip");
    } catch {
      setNotice("The download could not be made. Try again.");
    } finally {
      setBusy(false);
    }
  };

  // ---- pointer: a tap picks, a drag orbits; with no button down, the pointer previews
  const down = useRef<{ x: number; y: number; t: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    down.current = { x: e.clientX, y: e.clientY, t: Date.now() };
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = down.current;
    down.current = null;
    if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6 || Date.now() - d.t > 600) return;
    const hit = sceneRef.current?.pick(e.clientX, e.clientY);
    const twoStep = TOUCH_PREVIEW && e.pointerType === "touch" && pending && !pending.sticky;
    if (!hit) {
      if (twoStep) setMh(null);
      else if (!pending) {
        setSelected([]);
        setAdjust(null);
      }
      return;
    }
    if ("marker" in hit) {
      if (!pending) return;
      if (twoStep && !(armed && hoverMarker === hit.marker)) {
        // first tap shows where it would go; tapping the same marker again places it
        setMh({ key: pending, i: hit.marker, armed: true, x: 0, y: 0 });
        return;
      }
      clickMarker(hit.marker);
    } else if (!pending) clickPart(hit.uid, e.ctrlKey || e.metaKey);
    else if (twoStep) setMh(null);
  };

  // hover is worked out once per animation frame from the latest pointer position
  const moveAt = useRef<{ x: number; y: number } | null>(null);
  const moveRaf = useRef(0);
  const hoverTick = useRef<() => void>(() => {});
  const tick = () => {
    moveRaf.current = 0;
    const at = moveAt.current;
    const s = sceneRef.current;
    if (!at || !s) return;
    const box = holder.current?.getBoundingClientRect();
    const lx = at.x - (box?.left ?? 0), ly = at.y - (box?.top ?? 0);
    if (pending) {
      if (armed) return;
      const i = s.pickMarker(at.x, at.y);
      setMh((cur) => (i < 0 ? (cur ? null : cur) : cur && cur.key === pending && cur.i === i ? cur : { key: pending, i, armed: false, x: lx, y: ly }));
      return;
    }
    const hit = s.pick(at.x, at.y);
    if (hit && "marker" in hit) {
      setMh((cur) => (cur && cur.key === markerList && cur.i === hit.marker ? cur : { key: markerList, i: hit.marker, armed: false, x: lx, y: ly, w: box?.width ?? 300 }));
      setHover(null);
    } else {
      setMh((cur) => (cur ? null : cur));
      setHover(hit ? [hit.uid] : null);
    }
  };
  useLayoutEffect(() => {
    hoverTick.current = tick;
  });
  const onPointerMove = (e: React.PointerEvent) => {
    if (e.pointerType === "touch" || e.buttons !== 0) return;
    moveAt.current = { x: e.clientX, y: e.clientY };
    if (!moveRaf.current) moveRaf.current = requestAnimationFrame(() => hoverTick.current());
  };
  const onPointerLeave = (e: React.PointerEvent) => {
    if (e.pointerType === "touch") return;
    moveAt.current = null;
    if (!armed) setMh(null);
    if (hoverRow === null) setHover(null);
  };

  // ---- grouping in the tree (never touches Placed.group: hand-made groups are still collision-checked)
  const selAsm = useMemo(() => exactAsm(tree, selected), [tree, selected]);
  const canGroup = selected.length >= 2 && !selAsm;
  const groupSel = (uids = selected, name?: string) => {
    let id = "";
    updateTree((t) => {
      const r = groupSelection(t, uids, name ?? `Group ${t.nextAsm}`);
      id = r.id;
      return r.tree;
    });
    if (!id) return "";
    // open the path to it and the new assembly itself, and type its name
    const t = treeRef.current;
    const path: string[] = [];
    for (let a: string | null = t.asms[id]?.parent ?? null; a; a = t.asms[a]?.parent ?? null) path.push(`a:${a}`);
    openKeys([...path, `a:${id}`]);
    if (!name) setRenaming(id);
    return id;
  };
  const ungroup = (asmId: string | null = selAsm) => {
    if (!asmId) return;
    updateTree((t) => dissolve(t, asmId));
    setRenaming(null);
  };
  const renameAsm = (asmId: string, name: string) => {
    updateTree((t) => rename(t, asmId, name));
    setRenaming(null);
  };
  const startRename = (asmId: string | null = selAsm) => {
    if (!asmId) return;
    const t = treeRef.current;
    const path: string[] = [];
    for (let a: string | null = t.asms[asmId]?.parent ?? null; a; a = t.asms[a]?.parent ?? null) path.push(`a:${a}`);
    openKeys(path);
    setListView("tree");
    setRenaming(asmId);
  };
  /** where the selection could move to: every assembly not inside it, and the top level */
  const moveTargets = useMemo(() => {
    if (!selected.length) return [];
    const sel = new Set(selected);
    const out: { id: string; name: string; depth: number }[] = [];
    const walk = (children: Child[], depth: number) => {
      for (const c of children) {
        if ("part" in c) continue;
        const lv = leaves(tree, c.asm);
        if (lv.length && lv.every((u) => sel.has(u))) continue;
        out.push({ id: c.asm, name: tree.asms[c.asm].name, depth });
        walk(tree.asms[c.asm].children, depth + 1);
      }
    };
    walk(tree.root, 0);
    return out;
  }, [tree, selected]);
  const moveSelInto = (to: string | null) => {
    const nodes: Child[] = selAsm ? [{ asm: selAsm }] : selected.map((u) => ({ part: u }));
    updateTree((t) => moveInto(t, nodes, to));
    if (to) openKeys([`a:${to}`]);
  };


  // ---- saving and sharing: one document format for everything (lib/doc), kept in this
  // browser (lib/store) and shared as links that hold the whole build (lib/share)
  const [buildName, setBuildName] = useState(UNTITLED);
  /** what the build on screen was last saved as: a local id, or "c:<id>" for the account */
  const [savedId, setSavedId] = useState<string | null>(null);
  /** for a build in the account: the revision on screen (sent with the next save) */
  const [cloudRev, setCloudRev] = useState<number | null>(null);
  const cloudId = savedId?.startsWith(CLOUD_DRAFT) ? savedId.slice(CLOUD_DRAFT.length) : null;
  const acct = useCloud();
  const [conflict, setConflict] = useState<BuildSummary | null>(null);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [shortLink, setShortLink] = useState<{ url: string | null; busy: boolean; error: string | null }>({ url: null, busy: false, error: null });
  const [reporting, setReporting] = useState(false);
  const [savedJson, setSavedJson] = useState<string | null>(null);
  const [mine, setMine] = useState<SavedBuild[]>([]);
  const [savedList, setSavedList] = useState<SavedBuild[]>([]);
  const [dialog, setDialog] = useState<null | "open" | "share">(null);
  const [shareLink, setShareLink] = useState<string | null>(null);
  const [confirmNew, setConfirmNew] = useState(false);
  const restored = useRef(false);
  const markSaved = useRef(false);
  const plain = (list: Placed[]): PlainPart[] =>
    list.map((p) => ({
      uid: p.uid,
      partId: p.partId,
      matrix: p.matrix.elements,
      group: p.group,
      custom: p.custom && { baseId: p.custom.baseId, optionId: p.custom.optionId, length: p.custom.length },
      modified: p.modified,
      spin: p.spin && { key: p.spin.key, origin: p.spin.origin.toArray(), dir: p.spin.dir.toArray() },
    }));
  /** parts lifted out for a move still belong to the build */
  const allParts = useMemo(() => [...placed, ...(pending?.stash ?? [])], [placed, pending]);
  // while isolated, a save keeps the looks the build has outside isolate
  const docNow = (name = buildName): BuildDoc => serialize(plain(allParts), treeState, isolate ? isolate.prev : look, { name, catalog, run: runMeta });
  const docJson = useMemo(() => JSON.stringify(docNow()), [allParts, treeState, look, isolate, buildName, catalog, runMeta]); // eslint-disable-line react-hooks/exhaustive-deps
  const storeFailed = useRef(false);
  const storeError = (e: unknown) => setNotice(e instanceof StoreError || e instanceof Error ? e.message : "This browser would not save the build. Export it as a file instead.");
  useEffect(() => {
    if (markSaved.current) {
      markSaved.current = false;
      setSavedJson(docJson);
    }
    if (!restored.current) return;
    // the build is kept after every change, so a reload loses nothing
    const t = setTimeout(() => {
      try {
        saveDraft(allParts.length ? (JSON.parse(docJson) as BuildDoc) : null, savedId, cloudRev);
        storeFailed.current = false;
      } catch (e) {
        if (!storeFailed.current) storeError(e);
        storeFailed.current = true;
      }
    }, 800);
    return () => clearTimeout(t);
  }, [docJson, savedId, cloudRev]); // eslint-disable-line react-hooks/exhaustive-deps
  const clean = !!savedId && savedJson === docJson;
  const status = !allParts.length ? null : clean ? (cloudId ? "Saved to your account" : "Saved") : savedId ? "Unsaved changes" : "Not saved yet";

  /** load a document as the whole build (replacing what is there) */
  const loadDoc = async (doc: BuildDoc, how: { savedId?: string | null; rev?: number | null; clean?: boolean; notice?: string; action?: { label: string; run: () => void } } = {}) => {
    const { list, skipped } = await docParts(doc, parts);
    const groupOf = new Map<number, number>();
    const made: Placed[] = list.map((x) => {
      let group: number | null = null;
      if (x.g !== undefined) {
        if (!groupOf.has(x.g)) groupOf.set(x.g, nextGroup++);
        group = groupOf.get(x.g)!;
      }
      return {
        uid: nextUid++,
        partId: x.part.partId,
        file: x.part.file,
        matrix: x.part.local.clone(),
        group,
        connectors: x.part.connectors,
        custom: x.part.custom,
        spin: x.part.spin,
        ...(x.modified ? { modified: true } : {}),
      };
    });
    const t = fromTemplate(doc.tree, uidsByU(list, made.map((m) => m.uid)));
    const lk: Record<number, Look> = {};
    list.forEach((x, k) => {
      if (x.look) lk[made[k].uid] = x.look;
    });
    setMh(null);
    setPending(null);
    setAdjust(null);
    setSelected([]);
    setConfirmNew(false);
    fitNext.current = true;
    treeRef.current = t;
    setTreeState(t);
    setOpen(new Set(t.root.filter((c): c is { asm: string } => "asm" in c).map((c) => `a:${c.asm}`)));
    setIsolate(null);
    setLook(lk);
    setPlaced(made);
    const ri = doc.run ? list.findIndex((x) => x.u === doc.run!.i) : -1;
    setRunPick(doc.run && ri >= 0 ? { uid: made[ri].uid, body: doc.run.b, w: doc.run.w } : null);
    setRunDir(1);
    setRunHold([]);
    setBuildName(doc.name || UNTITLED);
    setSavedId(how.savedId ?? null);
    setCloudRev(how.rev ?? null);
    markSaved.current = !!how.savedId && how.clean !== false;
    setSavedJson(null);
    const miss = skippedNotice(skipped);
    setNotice([how.notice, miss].filter(Boolean).join(" ") || null, how.action);
  };

  const resetBuild = () => {
    cancelPending();
    treeRef.current = emptyTree;
    setTreeState(emptyTree);
    setOpen(new Set());
    setIsolate(null);
    setLook({});
    setPlaced([]);
    setSelected([]);
    setAdjust(null);
    setPending(null);
    setBuildName(UNTITLED);
    setSavedId(null);
    setCloudRev(null);
    setSavedJson(null);
    setConfirmNew(false);
    setNotice(null);
  };
  const newBuild = () => {
    if (allParts.length && !clean && !confirmNew) {
      setConfirmNew(true);
      setTimeout(() => setConfirmNew(false), 3000);
      return;
    }
    resetBuild();
  };
  /** a cloud error the person can act on, as a notice; false when the caller handles it */
  const cloudNotice = (e: unknown): boolean => {
    if (e instanceof CloudError && e.code === "terms_required") {
      window.location.assign("/welcome?next=/assemble");
      return true;
    }
    if (e instanceof CloudError && e.status === 401) {
      setNotice("You are signed out. Sign in again to save to your account.", { label: "Sign in", run: () => window.location.assign("/sign-in?next=/assemble") });
      return true;
    }
    setNotice(e instanceof CloudError ? e.message : "Something went wrong with your account. Try again.");
    return true;
  };
  /** save the build on screen to the account: a new build, or a new revision of the one open */
  const saveToCloud = async (how: { rev?: number; asCopy?: string } = {}) => {
    const name = how.asCopy ?? buildName;
    const doc = docNow(name);
    const json = JSON.stringify(doc);
    setCloudBusy(true);
    try {
      const rev = how.rev ?? cloudRev;
      const s = how.asCopy || !cloudId || rev === null ? await cloud.createBuild({ kind: "build", name, doc }) : await cloud.updateBuild(cloudId, { rev, name, doc });
      setConflict(null);
      if (savedId && !cloudId && !how.asCopy) {
        try {
          markCloud({ [savedId]: s.id });
        } catch {
          // only the "In your account" tag is lost
        }
      }
      setSavedId(CLOUD_DRAFT + s.id);
      setCloudRev(s.rev);
      setBuildName(s.name);
      // the server may tidy the name; what is on screen now is what is saved
      setSavedJson(s.name === name ? json : JSON.stringify(docNow(s.name)));
      try {
        saveDraft(JSON.parse(json) as BuildDoc, CLOUD_DRAFT + s.id, s.rev);
      } catch {
        // the draft is a convenience
      }
      setNotice(`Saved "${s.name}" to your account.`);
      void acct.refresh();
    } catch (e) {
      if (e instanceof CloudError && e.code === "conflict" && e.data.current) setConflict(e.data.current as BuildSummary);
      else if (e instanceof CloudError && e.unreachable) {
        try {
          saveBuild(name, doc);
          setNotice("Could not reach your account. Saved in this browser for now.");
        } catch (err) {
          storeError(err);
        }
      } else if (e instanceof CloudError && e.code === "not_found") {
        // deleted elsewhere: the next save makes a new one
        setSavedId(null);
        setCloudRev(null);
        setNotice("This build is no longer in your account. Save again to add it as a new build.");
      } else cloudNotice(e);
    } finally {
      setCloudBusy(false);
    }
  };
  const openCloud = async (b: { id: string; name: string }, how: { keep?: boolean } = {}) => {
    try {
      const full = await cloud.getBuild(b.id);
      const kept = how.keep === false || CLOUD_DRAFT + b.id === savedId ? null : keepCurrent();
      setDialog(null);
      setConflict(null);
      await loadDoc(full.doc, { savedId: CLOUD_DRAFT + full.id, rev: full.rev, notice: `Opened "${full.name}" from your account.${kept ? ` Your previous build is in this browser's list as "${kept}".` : ""}` });
    } catch (e) {
      cloudNotice(e);
    }
  };
  const saveNow = () => {
    if (acct.me && !shared) {
      if (!acct.ready) {
        window.location.assign("/welcome?next=/assemble");
        return;
      }
      void saveToCloud();
      return;
    }
    try {
      const b = saveBuild(buildName, docNow(), savedId ?? undefined);
      setSavedId(b.id);
      setSavedJson(docJson);
      saveDraft(JSON.parse(docJson) as BuildDoc, b.id);
      setNotice(`Saved "${b.name}" in this browser.`);
    } catch (e) {
      storeError(e);
    }
  };
  /** before something replaces an unsaved build, keep it in the saved list */
  const keepCurrent = (label?: string): string | null => {
    if (!allParts.length || clean) return null;
    try {
      const b = saveBuild(label ?? buildName, docNow(label ?? buildName), label ? undefined : (savedId ?? undefined));
      return b.name;
    } catch {
      return null;
    }
  };
  const fileName = (name: string) => `${name.replace(/[^A-Za-z0-9 _-]+/g, "").trim().replace(/\s+/g, "-") || "build"}.gfbuild.json`;
  const exportDoc = (doc: BuildDoc) => downloadBlob(JSON.stringify(doc, null, 1), fileName(doc.name), "application/json");
  const openDialog = () => {
    setSavedList(loadStore().builds);
    setDialog("open");
  };
  const openSaved = async (b: SavedBuild) => {
    const kept = b.id === savedId ? null : keepCurrent();
    setDialog(null);
    await loadDoc(b.doc, { savedId: b.id, notice: `Opened "${b.name}".${kept ? ` Your previous build is in the list as "${kept}".` : ""}` });
  };
  const importFile = async (f: File) => {
    try {
      const doc = parseDoc(await f.text());
      const kept = keepCurrent();
      setDialog(null);
      await loadDoc(doc, { notice: `Imported "${doc.name}".${kept ? ` Your previous build is in the list as "${kept}".` : ""}` });
    } catch (e) {
      setNotice(e instanceof DocError ? e.message : "That file could not be read.");
    }
  };
  const shareUrlFor = async (doc: BuildDoc) => `${window.location.origin}${window.location.pathname}#${await encodeShare(doc)}`;
  const shortUrlOf = (shareId: string | null | undefined) => (shareId ? `${window.location.origin}/b/${shareId}` : null);
  const openShare = () => {
    setShortLink({ url: shortUrlOf(acct.builds.find((b) => b.id === cloudId)?.shareId), busy: false, error: null });
    setShareLink(null);
    setDialog("share");
    shareUrlFor(docNow()).then(setShareLink, () => setNotice("The share link could not be made. Export the build as a file instead."));
  };
  /** a share link in the address: open it as the visitor's own copy, keeping what they had */
  const openSharedFromHash = async (): Promise<boolean> => {
    let doc: BuildDoc | null = null;
    try {
      doc = await decodeShare(window.location.hash);
    } catch (e) {
      history.replaceState(null, "", window.location.pathname + window.location.search);
      setNotice(e instanceof DocError ? e.message : "This share link could not be read.");
      return true;
    }
    if (!doc) return false;
    let kept: string | null = null;
    const st = loadStore();
    if (allParts.length) kept = keepCurrent("Before opening shared build");
    else if (st.draft?.parts.length) {
      try {
        kept = saveBuild("Before opening shared build", st.draft).name;
      } catch {
        kept = null;
      }
    }
    history.replaceState(null, "", window.location.pathname + window.location.search);
    await loadDoc(doc, { notice: `Opened a shared build: ${doc.name}. This is your own copy to change.${kept ? ` What you had before is saved as "${kept}" (Open).` : ""}` });
    return true;
  };
  /** ?module=<id> (the configurator's Open in builder): that official module as the visitor's own
   *  build, keeping what they had, as a share link does */
  const openModuleFromQuery = async (): Promise<boolean> => {
    const q = new URLSearchParams(window.location.search);
    const id = q.get("module");
    if (!id) return false;
    q.delete("module");
    history.replaceState(null, "", window.location.pathname + (q.size ? `?${q}` : "") + window.location.hash);
    const e = library.find((x) => x.id === id && x.tier === "module");
    if (!e) {
      setNotice("That module is not in the build tool yet.");
      return true;
    }
    let kept: string | null = null;
    const st = loadStore();
    if (allParts.length) kept = keepCurrent("Before opening a module");
    else if (st.draft?.parts.length) {
      try {
        kept = saveBuild("Before opening a module", st.draft).name;
      } catch {
        kept = null;
      }
    }
    await loadDoc(parseDoc(e.doc), {
      notice: `Opened ${e.doc.name} from the configurator. This is your own copy to change.${kept ? ` What you had before is saved as "${kept}" (Open).` : ""}`,
    });
    return true;
  };
  useEffect(() => {
    let alive = true;
    // the share page shows its build and never touches what this browser keeps
    if (shared && initialDoc) {
      setMine(loadStore().assemblies);
      void loadDoc(initialDoc);
      return;
    }
    (async () => {
      const st = loadStore();
      setMine(st.assemblies);
      const told = takeNextNotice();
      const fromHash = (await openSharedFromHash()) || (await openModuleFromQuery());
      if (!alive) return;
      if (!fromHash && !new URLSearchParams(window.location.search).get("inspect") && st.draft?.parts.length) {
        if (st.draftOf?.startsWith(CLOUD_DRAFT)) {
          // a build from the account: still that build (and revision) until saved; the
          // account check below clears it if nobody is signed in any more
          await loadDoc(st.draft, { savedId: st.draftOf, rev: st.draftRev ?? null, clean: false, notice: told ?? "Picked up where you left off.", action: told ? undefined : { label: "Start new", run: resetBuild } });
        } else {
          const saved = st.draftOf ? st.builds.find((b) => b.id === st.draftOf) : undefined;
          // it may have changed since it was saved
          const clean = !!saved && JSON.stringify(saved.doc) === JSON.stringify(st.draft);
          await loadDoc(st.draft, { savedId: saved?.id ?? null, clean, notice: told ?? "Picked up where you left off.", action: told ? undefined : { label: "Start new", run: resetBuild } });
        }
      } else if (told) setNotice(told);
      restored.current = true;
    })().catch(() => {
      restored.current = true;
    });
    const onHash = () => void openSharedFromHash();
    window.addEventListener("hashchange", onHash);
    return () => {
      alive = false;
      window.removeEventListener("hashchange", onHash);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // signed out (or the session ended) with a build from the account on screen: it is closed,
  // so it does not stay on a shared computer. It is still in the account.
  useEffect(() => {
    if (shared || acct.me !== false || !cloudId) return;
    clearCloudDraft();
    resetBuild();
    setNotice("You are signed out, so the build from your account was closed. It is still in your account.");
  }, [acct.me, cloudId]); // eslint-disable-line react-hooks/exhaustive-deps
  // a build from the account picked up from the draft: unchanged since it was saved?
  const checkedDraft = useRef<string | null>(null);
  useEffect(() => {
    if (!acct.ready || !cloudId || savedJson !== null || checkedDraft.current === cloudId) return;
    checkedDraft.current = cloudId;
    const canon = (x: unknown) => JSON.stringify(x, (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
    const here = docJson;
    cloud.getBuild(cloudId).then(
      (full) => {
        if (full.rev === cloudRev && canon(full.doc) === canon(JSON.parse(here))) setSavedJson(here);
      },
      () => {},
    );
  }, [acct.ready, cloudId, savedJson]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- the share page: copy the build into the visitor's own work
  const [forking, setForking] = useState(false);
  const editCopy = () => {
    if (!shared) return;
    const doc = docNow();
    let kept: string | null = null;
    try {
      const st = loadStore();
      if (st.draft?.parts.length) kept = saveBuild("Before opening shared build", st.draft).name;
      saveDraft(doc, null);
    } catch (e) {
      storeError(e);
      return;
    }
    setNextNotice(`Opened a copy of "${shared.name}". It is yours to change.${kept ? ` What you had before is saved as "${kept}" (Open).` : ""}`);
    window.location.assign("/assemble");
  };
  const saveSharedCopy = async () => {
    if (!shared) return;
    if (acct.me && !acct.ready) {
      window.location.assign(`/welcome?next=${encodeURIComponent(window.location.pathname)}`);
      return;
    }
    if (acct.ready) {
      setForking(true);
      try {
        const b = await cloud.fork(shared.shareId);
        setNotice(`Saved "${b.name}" to your account. Open it from the build tool.`, { label: "Go to the build tool", run: () => window.location.assign("/assemble") });
      } catch (e) {
        cloudNotice(e);
      }
      setForking(false);
      return;
    }
    try {
      const b = saveBuild(shared.name, docNow(shared.name));
      setNotice(`Saved "${b.name}" in this browser. Open it from the build tool.`, { label: "Go to the build tool", run: () => window.location.assign("/assemble") });
    } catch (e) {
      storeError(e);
    }
  };

  /** keep the selected assembly for reuse: it shows in the tray under My assemblies */
  const saveSelAssembly = () => {
    if (!selAsm) return;
    const first = toTemplateFirst(tree, selAsm);
    const p0 = placed.find((p) => p.uid === first);
    if (!p0) return;
    // moved so the first part sits at the origin; turned as it is in the build, so it stands the same way
    const at = new THREE.Vector3().setFromMatrixPosition(p0.matrix);
    const doc = serialize(plain(placed), tree, look, {
      name: tree.asms[selAsm].name,
      gf: "assembly",
      asmId: selAsm,
      catalog,
      rebase: new THREE.Matrix4().makeTranslation(at.x, at.y, at.z).elements,
    });
    const keepHere = () => {
      try {
        const b = saveAssembly(tree.asms[selAsm].name, doc);
        setMine(loadStore().assemblies);
        return b;
      } catch (e) {
        storeError(e);
        return null;
      }
    };
    if (acct.ready && !shared) {
      cloud.createBuild({ kind: "assembly", name: tree.asms[selAsm].name, doc }).then(
        (b) => {
          void acct.refresh();
          setNotice(`Saved "${b.name}" to My assemblies in your account. It is in the tray under Assemblies.`);
        },
        (e) => {
          if (e instanceof CloudError && e.unreachable) {
            if (keepHere()) setNotice("Could not reach your account. Saved in this browser for now.");
          } else cloudNotice(e);
        },
      );
      return;
    }
    const b = keepHere();
    if (b) setNotice(`Saved "${b.name}" to My assemblies. It is in the tray under Assemblies.`);
  };
  // My assemblies: the account's first, then this browser's (minus those already uploaded)
  const library2 = useMemo(
    () => [
      ...library,
      ...acct.assemblies.map((a): LibEntry => ({ id: CLOUD_DRAFT + a.summary.id, tier: "mine", doc: a.doc })),
      ...mine.filter((b) => !(acct.ready && b.cloud)).map((b): LibEntry => ({ id: b.id, tier: "mine", doc: b.doc })),
    ],
    [library, mine, acct.assemblies, acct.ready],
  );

  // ---- the tree rows
  const treeParts = useMemo(() => placed.map((p) => ({ uid: p.uid, partId: p.partId, custom: p.custom?.length })), [placed]);
  const treeRows = useMemo(() => visibleRows(tree, treeParts, open), [tree, treeParts, open]);
  /** the row to light: the hovered row, or the deepest visible row holding the part hovered in the view */
  const hoverKey = useMemo(() => {
    if (hoverRow) return hoverRow;
    if (hover.length !== 1) return null;
    let key: string | null = null;
    for (const r of treeRows) if ((r.kind === "part" ? [r.uid] : r.uids).includes(hover[0])) key = r.key;
    return key;
  }, [hoverRow, hover, treeRows]);
  const selectRows = (uids: number[], mode: SelectMode, rowKey: string) => {
    setAdjust(null);
    if (mode === "toggle") {
      setSelected((cur) => (uids.every((u) => cur.includes(u)) ? cur.filter((u) => !uids.includes(u)) : [...cur, ...uids.filter((u) => !cur.includes(u))]));
    } else if (mode === "range" && lastRowKey.current) {
      const a = treeRows.findIndex((r) => r.key === lastRowKey.current);
      const b = treeRows.findIndex((r) => r.key === rowKey);
      if (a < 0 || b < 0) setSelected(uids);
      else {
        const set = new Set<number>();
        for (const r of treeRows.slice(Math.min(a, b), Math.max(a, b) + 1)) for (const u of r.kind === "part" ? [r.uid] : r.uids) set.add(u);
        setSelected([...set]);
      }
      return;
    } else setSelected(uids);
    lastRowKey.current = rowKey;
  };
  const toggleOpen = (key: string) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const rowAction = (r: Row, a: RowAction) => {
    const uids = r.kind === "part" ? [r.uid] : r.uids;
    if (a === "dissolve" && r.kind === "asm") ungroup(r.id);
    if (a === "rename" && r.kind === "asm") startRename(r.id);
    if (a === "delete") deleteParts(uids);
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (e.key === "Escape") {
        if (!pendingRef.current && isolate) exitIsolate();
        cancelPending();
      }
      if ((e.key === "Delete" || e.key === "Backspace") && selected.length && !pending) remove();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "g" && !pending) {
        e.preventDefault();
        if (e.shiftKey) ungroup();
        else if (canGroup) groupSel();
        return;
      }
      if (e.key === "F2" && selAsm) {
        e.preventDefault();
        startRename();
        return;
      }
      if (!mod && e.key.toLowerCase() === "r" && adjust) reAdjust(adjust.which, adjust.rot + 1);
    };
    // hover never outlives the window losing focus
    const blur = () => {
      setHover(null);
      setMh((cur) => (cur && !cur.armed ? null : cur));
    };
    window.addEventListener("keydown", key);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", blur);
    };
  });

  // ---- test hook
  useEffect(() => {
    const w = window as unknown as { __gfBuild?: unknown };
    w.__gfBuild = makeTestHook({
      sceneRef,
      placedRef,
      colliding,
      mates: mates.pairs.length,
      look,
      checking,
      selected,
      pending,
      adjust,
      adjustInfo,
      jointPins: jointPins.length,
      jointShaft: jointShaft && { partId: jointShaft.partId, length: jointShaft.length, custom: !!jointShaft.custom },
      interfaceSweep: async (targetId: string, itemId: string) => {
        const entry = (id: string) => library.find((e) => e.id === id);
        const te = entry(targetId), ie = entry(itemId);
        if (!te || !ie) return null;
        const tl = (await docParts(te.doc, parts)).list, il = (await docParts(ie.doc, parts)).list;
        const titem = makeItem(te.doc.name, tl.map((x) => x.part), types, te.doc.name);
        const cur = itemAt(titem, new THREE.Matrix4(), titem.parts.map((_, k) => 100000 + k), 99999);
        const item = makeItem(ie.doc.name, il.map((x) => x.part), types, ie.doc.name);
        await Promise.all(
          [...cur, ...item.parts].map(async (q) => {
            const key = geoKey(q);
            if (!loaded.current.has(key)) loaded.current.set(key, await loadGeometry(q));
          }),
        );
        return interfaceReport(cur, item, types, clashWith(cur));
      },
      pinsNeeded: pinsNeeded.length,
      tree,
      open,
      hoverMarker,
      hover,
      previewRef,
      addPreviewRef,
      previewAdd: (kind) => setAddHover(kind ? { kind, on: placedRef.current } : null),
      hoverAt: (x, y) => {
        // the per-frame hover work, run now (the checks time it without waiting for a frame)
        moveAt.current = { x, y };
        hoverTick.current();
      },
      expandAll: () => setOpen(new Set(allKeys(tree, treeParts))),
      collapseAll: () => setOpen(new Set()),
      group: (uids, name) => groupSel(uids, name),
      dissolve: (asmId) => ungroup(asmId),
      loadRaw: (list) => {
        const made: Placed[] = [];
        for (const it of list) {
          const p = partOf(it.part);
          if (p) made.push({ uid: nextUid++, partId: p.partId, file: p.file, matrix: matrixFromRowMajor(it.matrix), group: null, connectors: p.connectors });
        }
        fitNext.current = true;
        setPending(null);
        setAdjust(null);
        setSelected([]);
        setTreeState(emptyTree);
        setPlaced(made);
      },
      select: (uids) => {
        setAdjust(null);
        setSelected(uids);
      },
      doc: () => docNow(),
      load: (doc) => loadDoc(parseDoc(doc)),
      shareUrl: () => shareUrlFor(docNow()),
      library: () =>
        library2.map((e) => ({
          id: e.id,
          tier: e.tier,
          name: e.doc.name,
          parts: e.doc.parts.length,
          top: e.doc.tree.filter((n) => typeof n === "object").map((n) => (n as { n: string }).n),
          raw: e.doc.parts.map((d) => ({ part: d.p, matrix: [...d.m, 0, 0, 0, 1] })),
        })),
      store: () => loadStore(),
      isolate: (mode, uids) => (mode ? startIsolate(mode, uids ?? selected) : exitIsolate()),
      isolateState: isolate ? { mode: isolate.mode, uids: isolate.uids, prev: isolate.prev } : null,
      runState: { active: runActive, playing: runPlaying, ok: !!plan?.ok, error: plan && plan.reason === "locked" ? (plan.message ?? null) : null, rpm: runRpm, reversed: runDir === -1, maxRpm: runMax, ends },
      run: {
        plan: (o) => runSummary(planRun(placedRef.current, mechAll, types, { ...runOpts, ...(o?.input ? { input: o.input } : {}), ...(o?.w ? { w: o.w } : {}), ...(o?.hold ? { hold: o.hold } : {}) })),
        start: (o) => {
          if (o?.input || o?.w) setRunPick({ uid: o.input?.uid ?? plan?.input?.uid ?? 0, body: o.input?.body, w: o.w });
          if (o?.hold) setRunHold(o.hold);
          setRunActive(true);
          setRunPlaying(true);
        },
        pause: () => setRunPlaying(false),
        stop: () => {
          stopRun();
          setRunHold([]);
        },
        set: (o) => {
          if (o.max !== undefined) setMaxRpm(o.max);
          if (o.rpm !== undefined) setRunRpm(o.rpm);
          if (o.reversed !== undefined) setRunDir(o.reversed ? -1 : 1);
          if (o.input) setRunPick({ uid: o.input.uid, body: o.input.body });
        },
        step: (theta) => {
          setRunPlaying(false);
          const sc = sceneRef.current;
          sc?.setRunPlaying(false);
          sc?.stepRun(theta);
        },
        pose: () => sceneRef.current?.runPose() ?? [],
        theta: () => sceneRef.current?.runTheta() ?? 0,
        speed: () => sceneRef.current?.runSpeed() ?? null,
        advance: (seconds) => {
          const sc = sceneRef.current;
          if (!sc) return 0;
          const t0 = sc.runTheta();
          sc.tickRun(seconds);
          return sc.runTheta() - t0;
        },
        frameMs: () => sceneRef.current?.runFrameStats().frameMs ?? null,
        frameStats: () => sceneRef.current?.runFrameStats() ?? null,
        residual: () => {
          // how far every part mesh is from its placed matrix, and how many body meshes are left
          const sc = sceneRef.current;
          let worst = 0;
          for (const p of placedRef.current) {
            const m = sc?.meshes.get(p.uid);
            if (m) worst = Math.max(worst, ...m.matrix.elements.map((e, i) => Math.abs(e - p.matrix.elements[i])));
          }
          return { maxDiff: worst, extras: sc ? sc.root.children.filter((c) => c.userData.body).length : 0 };
        },
      },
      cloud: () => ({
        user: acct.me ? { id: acct.me.id, email: acct.me.email, displayName: acct.me.displayName, termsAccepted: acct.me.termsAccepted } : null,
        builds: acct.builds,
        assemblies: acct.assemblies.map((a) => a.summary),
        savedCloudId: cloudId,
        rev: cloudRev,
        status,
      }),
    });
  });

  // ?inspect=ID starts with one part and all of its connectors shown
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("inspect");
    if (id && parts[id]?.file) {
      setShowAll(true);
      pickTray(id);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- tray contents
  const trayParts = useMemo(() => {
    const s = q.trim().toLowerCase();
    return Object.values(parts)
      .filter((p) => p.file && (tab === "All" || p.group === tab) && (!s || `${p.id} ${p.name}`.toLowerCase().includes(s)))
      .sort((a, b) => Number(b.connectors.length > 0) - Number(a.connectors.length > 0) || a.id.localeCompare(b.id));
  }, [parts, tab, q]);

  const names = (ids: number[]) =>
    ids.map((u) => placed.find((p) => p.uid === u)?.partId ?? "?");
  const message =
    colliding.length > 0
      ? colliding.length === 1
        ? `${names(colliding[0]).join(" and ")} run into each other.`
        : `${colliding.length} pairs of parts run into each other: ${colliding.slice(0, 3).map((c) => names(c).join(" and ")).join("; ")}${colliding.length > 3 ? "; ..." : ""}.`
      : null;

  // the selected part while a plan exists: its rate, and "Drive from here"
  const selRun = (() => {
    if (!single || !plan || plan.reason === "nothing") return null;
    const core = mechAll[single.partId]?.bodies.some((b) => b.id === "sun");
    const body = core ? "sun" : "main";
    const r = plan.ok ? plan.rates[`${single.uid}:${body}`] : undefined;
    const isInput = plan.input?.uid === single.uid && plan.input.body === body;
    let rate: string | null = null;
    if (r && plan.ok) {
      const v = Number(r.n) / Number(r.d);
      const exact = r.d === "1" ? r.n : `${r.n}/${r.d}`;
      rate = isInput ? "This part is the input." : v === 0 ? "Stays still while the build runs." : `${+v.toFixed(3)}x the input${core ? " (its sun)" : ""}, ${exact}${v < 0 ? ", turning the other way" : ""}`;
    }
    const canDrive = !isInput && (core || runSel.drivable.has(single.uid));
    return { rate, canDrive, label: core ? "Drive from its sun" : "Drive from here", onDrive: () => pickRunInput(core ? `${single.uid}:sun` : `${single.uid}`) };
  })();
  const selLabel = single
    ? `${single.partId}${single.custom ? `, ${single.custom.length} mm` : ""}`
    : selParts.length
      ? selAsm
        ? `${tree.asms[selAsm].name} (${selParts.length} parts)`
        : selParts.every((p) => p.partId === selParts[0].partId && p.custom?.length === selParts[0].custom?.length)
          ? `${selParts[0].partId}${selParts[0].custom ? `, ${selParts[0].custom.length} mm` : ""} x${selParts.length}`
          : `${selParts.length} parts`
      : null;
  /** what the next plain click on a selected part in the view will pick */
  const selHint = (() => {
    if (!selParts.length) return null;
    if (single) {
      const path = pathOf(tree, single.uid);
      if (!path.length) return null;
      return `Part of ${tree.asms[path[path.length - 1]].name}. Click it again in the view to start from ${tree.asms[path[0]].name}.`;
    }
    if (selAsm) {
      const nestedAsm = tree.asms[selAsm].children.some((c) => "asm" in c);
      return nestedAsm ? "Click a part of it again in the view to go one level in." : "Click a part again in the view to work on it alone.";
    }
    return null;
  })();

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[17rem_minmax(0,1fr)_17rem]" data-testid="builder">
      {/* scene */}
      <div className="order-1 min-w-0 lg:order-2">
        {shared ? (
          <ShareBanner info={shared} onEditCopy={editCopy} onSaveCopy={() => void saveSharedCopy()} onReport={() => setReporting(true)} saving={forking} />
        ) : (
        <BuildBar
          name={buildName}
          onRename={(n) => setBuildName(n.trim().replace(/\s+/g, " ").slice(0, 80) || UNTITLED)}
          status={status}
          onSave={saveNow}
          onOpen={openDialog}
          onShare={openShare}
          onNew={newBuild}
          confirmNew={confirmNew}
          empty={!allParts.length || cloudBusy}
        />
        )}
        <div
          ref={holder}
          data-testid="build-canvas"
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          onPointerMove={onPointerMove}
          onPointerLeave={onPointerLeave}
          className={`relative h-[52vh] min-h-[320px] w-full overflow-hidden rounded-xl bg-[#15171c] lg:h-[70vh] ${hoverMarker !== null || hover.length ? "cursor-pointer" : ""}`}
        >
          {!pending && hoverMarker !== null && mh && markerList[hoverMarker]?.label && (
            <div
              className="pointer-events-none absolute z-20 max-w-[16rem] -translate-x-1/2 truncate rounded bg-black/75 px-2 py-1 text-xs text-white"
              style={{
                left: Math.min(Math.max(mh.x, 70), (mh.w ?? 300) - 70),
                top: Math.max(mh.y - 34, 4),
              }}
              data-testid="marker-label"
            >
              {markerList[hoverMarker].label}
            </div>
          )}
          {showAlign && adjust && adjustInfo && (
            <div
              className="absolute z-20 flex w-max max-w-[15rem] flex-col gap-1.5 rounded-lg border border-white/15 bg-[#15171c]/90 p-2 text-xs text-white/80 shadow-lg"
              style={
                anchor
                  ? {
                      left: Math.max(4, Math.min(anchor.x + 12, (holder.current?.clientWidth ?? 320) - 244)),
                      top: Math.max(48, Math.min(anchor.y - 40, (holder.current?.clientHeight ?? 320) - overlayH.bottom - (overlayH.align || 110) - 16)),
                    }
                  : { left: 8, top: 48 }
              }
              ref={alignRef}
              onPointerDown={(e) => e.stopPropagation()}
              onPointerUp={(e) => e.stopPropagation()}
              data-testid="align-bar"
              data-align={adjustInfo.align}
            >
              {adjustInfo.align === "aligned" && (
                <>
                  <span data-testid="align-status">
                    Holes line up{adjustInfo.turns > 1 ? ` (${(adjust.rot % adjustInfo.turns) + 1} of ${adjustInfo.turns})` : ""}
                  </span>
                  {adjustInfo.turns > 1 && (
                    <button className={`${btnMain} min-h-9`} onClick={() => reAdjust(adjust.which, adjust.rot + 1)} data-testid="next-alignment">
                      Next alignment
                    </button>
                  )}
                </>
              )}
              {adjustInfo.align === "none" && (
                <span className="text-amber-200" data-testid="align-status">
                  No turn lines up the holes on this joint. Rotate turns it freely.
                </span>
              )}
              {jointPins.length > 0 && (
                <button className={`${btn} min-h-9`} onClick={() => addPins(jointPins)} {...addHoverProps("pins")} data-testid="add-joint-pins">
                  Add {jointPins.length} pins
                </button>
              )}
              {jointShaft && (
                <button
                  className={`${btn} min-h-9`}
                  onClick={() => void addShaft()}
                  {...addHoverProps("shaft")}
                  disabled={busy}
                  data-testid="add-joint-shaft"
                  data-part={jointShaft.partId}
                  data-length={jointShaft.length}
                  data-custom={jointShaft.custom ? "1" : "0"}
                >
                  Add drive shaft ({jointShaft.custom ? `${jointShaft.partId}, ${jointShaft.length} mm` : jointShaft.partId})
                </button>
              )}
            </div>
          )}
          {!placed.length && !pending && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-6 text-center text-sm text-white/45">
              Pick a module, a group or a part to start. It goes in the middle.
            </div>
          )}
          <div className="absolute left-2 top-2 z-10 flex gap-2">
            <button className={`${btn} bg-[#15171c]/80`} onClick={() => sceneRef.current?.fit()} data-testid="fit">
              Fit view
            </button>
            <button
              className={`${btn} bg-[#15171c]/80 ${showAll ? "border-white/50 text-white" : ""}`}
              onClick={() => setShowAll((v) => !v)}
              data-testid="show-all"
            >
              {showAll ? "Hide connectors" : "Show connectors"}
            </button>
          </div>
          {placed.length > 0 && (
            <button
              className={`absolute right-2 top-2 z-10 flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium ${
                confirmClear ? "border-red-400 bg-red-500/80 text-white" : "border-red-400/60 bg-[#15171c]/80 text-red-200 hover:border-red-300 hover:text-white"
              }`}
              onClick={() => {
                if (!confirmClear) {
                  setConfirmClear(true);
                  setTimeout(() => setConfirmClear(false), 3000);
                  return;
                }
                setConfirmClear(false);
                cancelPending();
                setTreeState(emptyTree);
                setOpen(new Set());
                setIsolate(null);
                setLook({});
                setPlaced([]);
                setSelected([]);
                setAdjust(null);
                setPending(null);
              }}
              data-testid="clear"
            >
              <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" /></svg>
              {confirmClear ? "Click again to clear" : "Clear build"}
            </button>
          )}
          <div ref={bottomRef} className="pointer-events-none absolute inset-x-2 bottom-2 z-10 flex flex-col items-center gap-1.5 [&>*]:pointer-events-auto">
          {isolate && (
            <div className="mx-auto flex w-fit max-w-full flex-wrap items-center justify-center gap-2 rounded-lg border border-white/15 bg-[#15171c]/90 px-2 py-1.5 text-sm text-white/80" onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()} onPointerMove={(e) => e.stopPropagation()} data-testid="isolate-bar">
              <span className="whitespace-nowrap">
                Isolated: {isolate.uids.length} {isolate.uids.length === 1 ? "part" : "parts"}
              </span>
              <span role="group" aria-label="The rest" className="inline-flex overflow-hidden rounded-md border border-white/15 text-xs">
                {(
                  [
                    ["hide", "Hidden"],
                    ["ghost", "See-through"],
                  ] as const
                ).map(([m, label]) => (
                  <button
                    key={m}
                    aria-pressed={isolate.mode === m}
                    className={`px-2 py-1 ${isolate.mode === m ? "bg-[#4659BD] text-white" : "text-white/60 hover:bg-white/10"} ${m === "ghost" ? "border-l border-white/15" : ""}`}
                    onClick={() => startIsolate(m, isolate.uids)}
                    data-testid={`isolate-bar-${m}`}
                  >
                    {label}
                  </button>
                ))}
              </span>
              <button className="rounded-md border border-white/25 px-2 py-1 text-xs font-medium text-white hover:border-white/60" onClick={exitIsolate} data-testid="isolate-exit">
                Exit isolate
              </button>
            </div>
          )}
          {plan && !pending && plan.reason !== "nothing" && (
            <RunBar
              plan={plan}
              playing={runActive && runPlaying && plan.ok}
              rpm={runRpm}
              maxRpm={runMax}
              ends={ends}
              onMax={setMaxRpm}
              onSwap={() => ends?.output && pickRunInput(ends.output.value)}
              onShow={(uid) => {
                setAdjust(null);
                setSelected([uid]);
                setScrollTick((n) => n + 1);
              }}
              inputs={runSel.choices}
              inputValue={runInputValue}
              compact={narrow}
              onPlay={() => {
                if (!runActive) {
                  setRunActive(true);
                  setRunPlaying(true);
                } else setRunPlaying((v) => !v);
              }}
              onReset={() => {
                setRunPlaying(false);
                sceneRef.current?.setRunPlaying(false);
                sceneRef.current?.stepRun(0);
              }}
              onReverse={() => setRunDir((d) => -d)}
              onSpeed={setRunRpm}
              onInput={pickRunInput}
              onSelect={(uids) => {
                setAdjust(null);
                setSelected(uids);
              }}
            />
          )}
          </div>
          {checking && <div className="absolute bottom-2 right-2 z-10 rounded bg-black/50 px-2 py-1 text-xs text-white/60">Checking fit...</div>}
        </div>

        <div className="mt-3 min-h-[2.5rem] space-y-2 text-sm" aria-live="polite">
          {pending && (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-white/15 bg-white/5 px-3 py-2" data-testid="pending-bar">
              <span className="text-white/80" data-testid="pending-text">
                {pending.stash ? "Moving" : "Placing"} <b className="text-white">{pending.item.label}</b>.{" "}
                {armed ? "Tap Place here, or the same spot again." : hoverMarker !== null ? "Click to place here." : `Click a highlighted spot (${pending.cands.length}).`}
              </span>
              {armed && hoverMarker !== null && (
                <button className={btnMain} onClick={() => clickMarker(hoverMarker)} data-testid="place-here">
                  Place here
                </button>
              )}
              <button className={btn} onClick={cancelPending} data-testid="cancel">
                {pending.sticky && !pending.stash ? "Done" : "Cancel"}
              </button>
            </div>
          )}
          {adjust && adjustInfo && !pending && (adjustInfo.turns > 1 || adjustInfo.ends > 1) && (
            <div className="flex flex-wrap items-center gap-2 lg:hidden" data-testid="adjust-bar">
              <button className={btnMain} disabled={adjustInfo.turns < 2} onClick={() => reAdjust(adjust.which, adjust.rot + 1)}>
                {adjustInfo.align === "aligned" ? "Next alignment" : "Rotate"} ({(adjust.rot % adjustInfo.turns) + 1}/{adjustInfo.turns})
              </button>
              <button className={btn} disabled={adjustInfo.ends < 2} onClick={() => reAdjust(adjust.which + 1, 0)}>
                Other connector ({adjust.which + 1}/{adjustInfo.ends})
              </button>
              <button className={btn} onClick={remove}>
                Delete
              </button>
            </div>
          )}
          {message && (
            <div className="rounded-lg border border-[#e5484d]/60 bg-[#e5484d]/15 px-3 py-2 text-[#ffb3b5]" data-testid="collision">
              {message} Rotate, move or swap a red part.
            </div>
          )}
          {notice && (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-white/70" data-testid="notice">
              <span>{notice}</span>
              <span className="flex shrink-0 items-center gap-2">
                {noticeState?.action && (
                  <button
                    className={btn}
                    onClick={() => {
                      const run = noticeState.action!.run;
                      setNotice(null);
                      run();
                    }}
                    data-testid="notice-action"
                  >
                    {noticeState.action.label}
                  </button>
                )}
                <button className="text-white/50 hover:text-white" onClick={() => setNotice(null)} aria-label="Dismiss">
                  x
                </button>
              </span>
            </div>
          )}
        </div>
      </div>

      <Tray
        parts={trayParts}
        library={library2}
        groups={groups}
        tab={tab}
        onTab={setTab}
        q={q}
        onQ={setQ}
        pendingLabel={pending?.item.label ?? null}
        onPickPart={pickTray}
        onPickAssembly={(e) => void pickAssembly(e)}
        onDeleteMine={(e) => {
          if (e.id.startsWith(CLOUD_DRAFT)) {
            cloud.deleteBuild(e.id.slice(CLOUD_DRAFT.length)).then(() => acct.refresh(), cloudNotice);
            return;
          }
          try {
            deleteAssembly(e.id);
          } catch (err) {
            storeError(err);
          }
          setMine(loadStore().assemblies);
        }}
      />

      {dialog === "open" && (
        <OpenDialog
          builds={savedList}
          onOpen={(b) => void openSaved(b)}
          onRename={(b, name) => {
            try {
              renameBuild(b.id, name);
              if (b.id === savedId) setBuildName(name.trim().slice(0, 80) || buildName);
            } catch (e) {
              storeError(e);
            }
            setSavedList(loadStore().builds);
          }}
          onDelete={(b) => {
            try {
              deleteBuild(b.id);
            } catch (e) {
              storeError(e);
            }
            if (b.id === savedId) setSavedId(null);
            setSavedList(loadStore().builds);
          }}
          onExport={(b) => exportDoc(b.doc)}
          onImport={(f) => void importFile(f)}
          onClose={() => setDialog(null)}
          cloud={acct.ready ? acct.builds : null}
          cloudLoading={acct.loading}
          onCloudOpen={(b) => void openCloud(b)}
          onCloudRename={(b, name) => {
            if (!name.trim()) return;
            cloud.updateBuild(b.id, { rev: b.rev, name }).then(
              (s) => {
                if (s.id === cloudId) {
                  setBuildName(s.name);
                  setCloudRev(s.rev);
                }
                void acct.refresh();
              },
              (e) => (e instanceof CloudError && e.code === "conflict" ? (setNotice("That build changed somewhere else. The list is refreshed; try again."), void acct.refresh()) : cloudNotice(e)),
            );
          }}
          onCloudDelete={(b) => {
            cloud.deleteBuild(b.id).then(() => {
              if (b.id === cloudId) {
                setSavedId(null);
                setCloudRev(null);
              }
              void acct.refresh();
            }, cloudNotice);
          }}
          onAddToAccount={(b) =>
            void acct.upload([b], () => "build").then((r) => {
              setSavedList(loadStore().builds);
              setNotice(r.failed.length ? `"${b.name}" was not added: ${r.failed[0].reason}` : `Added "${b.name}" to your account.`);
            })
          }
          onAddAll={() => {
            const todo = loadStore().builds.filter((b) => !b.cloud);
            void acct.upload(todo, () => "build").then((r) => {
              setSavedList(loadStore().builds);
              setNotice(`Added ${r.ok} of ${todo.length} builds to your account.${r.failed.length ? ` Not added: ${r.failed.map((f) => `${f.name} (${f.reason})`).join("; ")}` : ""}`);
            });
          }}
        />
      )}
      {dialog === "share" && (
        <ShareDialog
          url={shareLink}
          limit={LINK_LIMIT}
          onExport={() => exportDoc(docNow())}
          onClose={() => setDialog(null)}
          short={
            shared
              ? undefined
              : ((): ShortLink => {
                  if (!acct.me) return { state: "signed-out" };
                  if (!acct.ready) return { state: "terms" };
                  if (!cloudId) return { state: "unsaved", dirty: !clean };
                  return { state: "ready", ...shortLink, dirty: !clean };
                })()
          }
          onSaveFirst={() => void saveToCloud()}
          onMakeShort={async () => {
            if (!cloudId) return;
            setShortLink((c) => ({ ...c, busy: true, error: null }));
            try {
              const r = await cloud.share(cloudId);
              setShortLink({ url: r.url, busy: false, error: null });
              void acct.refresh();
            } catch (e) {
              setShortLink({ url: null, busy: false, error: e instanceof CloudError ? e.message : "The short link could not be made. Try again." });
            }
          }}
          onStopShort={async () => {
            if (!cloudId) return;
            setShortLink((c) => ({ ...c, busy: true, error: null }));
            try {
              await cloud.stopSharing(cloudId);
              setShortLink({ url: null, busy: false, error: null });
              void acct.refresh();
            } catch (e) {
              setShortLink((c) => ({ ...c, busy: false, error: e instanceof CloudError ? e.message : "Sharing could not be stopped. Try again." }));
            }
          }}
        />
      )}
      {conflict && (
        <ConflictDialog
          name={buildName}
          at={conflict.updatedAt}
          busy={cloudBusy}
          onKeepMine={() => void saveToCloud({ rev: conflict.rev })}
          onOpenOther={() => {
            try {
              const mineName = `My version of ${buildName}`.slice(0, 80);
              saveBuild(mineName, docNow(mineName));
            } catch (e) {
              storeError(e);
              return;
            }
            void openCloud(conflict, { keep: false });
          }}
          onSaveCopy={() => void saveToCloud({ asCopy: `${buildName} (copy)`.slice(0, 80) })}
          onClose={() => setConflict(null)}
        />
      )}
      {acct.migrate && !shared && (
        <MigrateDialog
          builds={acct.migrate.builds}
          assemblies={acct.migrate.assemblies}
          onUpload={(items) => acct.upload(items, (b) => (acct.migrate!.assemblies.includes(b) ? "assembly" : "build"))}
          onClose={(c) => {
            acct.closeMigrate(c);
            setMine(loadStore().assemblies);
          }}
        />
      )}
      {reporting && shared && <ReportDialog shareId={shared.shareId} onClose={() => setReporting(false)} />}

      {/* panel */}
      <div className="order-3 min-w-0 space-y-4 text-sm" data-testid="panel">
        <SelectionPanel
          label={selLabel}
          hint={selHint}
          canGroup={canGroup}
          onGroup={() => groupSel()}
          asmSelected={!!selAsm}
          onUngroup={() => ungroup()}
          onRename={() => startRename()}
          onSaveAssembly={saveSelAssembly}
          moveTargets={moveTargets}
          onMoveInto={moveSelInto}
          single={single}
          selected={selected}
          adjust={adjust}
          adjustInfo={adjustInfo}
          onReAdjust={reAdjust}
          look={lookOf(selected)}
          onLook={(lk) => applyLook(selected, lk)}
          canIsolate={selected.length > 0 && selected.length < placed.length}
          isolateMode={isolate?.mode ?? null}
          onIsolate={(m) => startIsolate(m)}
          onExitIsolate={exitIsolate}
          onMove={startMove}
          onDelete={remove}
          parts={parts}
          swapChoices={swapChoices}
          onSwap={swapTo}
          template={template}
          limits={limits}
          lenText={lenText}
          onLenText={setLenText}
          onApplyLength={applyLength}
          busy={busy}
          run={selRun}
        />

        <PartsPanel
          tree={
            <BuildTree
              rows={treeRows}
              parts={parts}
              selected={new Set(selected)}
              hoverKey={hoverKey}
              lookOf={lookOf}
              onLook={applyLook}
              onSelect={selectRows}
              onHover={(uids, row) => setHover(uids, row)}
              onToggleOpen={toggleOpen}
              renaming={renaming}
              onRenaming={setRenaming}
              onRename={renameAsm}
              onMenu={rowAction}
              scrollTick={scrollTick}
            />
          }
          view={listView}
          onView={setListView}
          rows={rows}
          selected={selected}
          lookOf={lookOf}
          onLook={applyLook}
          onSelect={(uids) => {
            setAdjust(null);
            setSelected(uids);
          }}
          anyLook={placed.some((p) => look[p.uid])}
          onShowAll={() => {
            setIsolate(null);
            setLook({});
          }}
          pinsNeeded={pinsNeeded.length}
          onAddPins={() => addPins()}
          onDownload={download}
          busy={busy}
        />

        <section className="rounded-xl border border-white/10 bg-white/5 p-3 text-xs text-white/50">
          <h2 className="uppercase tracking-wide text-white/40">Markers</h2>
          <ul className="mt-2 space-y-1">
            {Object.entries(types).map(([id, t]) => (
              <li key={id} className="flex items-center gap-2">
                <span className="inline-block h-3 w-3 rounded-full" style={{ background: `#${(MARKER_COLOR[id] ?? 0xffffff).toString(16).padStart(6, "0")}` }} />
                {t.name}
              </li>
            ))}
          </ul>
          <p className="mt-2">Drag to turn the view, scroll or pinch to zoom. Press R to rotate the part you just placed.</p>
        </section>
      </div>
    </div>
  );
}
