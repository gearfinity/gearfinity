// window.__gfBuild: the hook the Playwright checks drive the build tool through.
import * as THREE from "three";
import type { Placed } from "@/lib/build3d";
import type { BuildDoc } from "@/lib/doc";
import { nested, type BuildTree } from "@/lib/tree";
import type { BuildScene, Look } from "./BuildScene";
import type { RunEnds } from "./RunBar";
import type { Adjust, Pending } from "./types";

export interface TestHookContext {
  sceneRef: { current: BuildScene | null };
  placedRef: { current: Placed[] };
  colliding: [number, number][];
  /** connector pairs joined in the build */
  mates: number;
  look: Record<number, Look>;
  checking: boolean;
  selected: number[];
  pending: Pending | null;
  adjust: Adjust | null;
  adjustInfo: { turns: number; ends: number; align: "aligned" | "none" | "n/a" } | null;
  /** missing pins on the joint just made, and in the whole build */
  jointPins: number;
  pinsNeeded: number;
  /** the drive shaft the joint just made could take */
  jointShaft: { partId: string; length: number; custom: boolean } | null;
  tree: BuildTree;
  open: Set<string>;
  hoverMarker: number | null;
  hover: number[];
  previewRef: { current: { partId: string; m: number[] }[] | null };
  /** what an Add pins / Add drive shaft button would add while it is hovered or focused; drawn: how many are on screen */
  addPreviewRef: { current: { kind: "pins" | "shaft"; parts: { partId: string; custom: number | null; m: number[] }[]; drawn: number } | null };
  /** show the add preview as hovering that button would (where the button shows), or null to end it */
  previewAdd: (kind: "pins" | "shaft" | null) => void;
  hoverAt: (x: number, y: number) => void;
  expandAll: () => void;
  collapseAll: () => void;
  group: (uids: number[], name?: string) => string;
  dissolve: (asmId: string) => void;
  loadRaw: (list: { part: string; matrix: number[] }[]) => void;
  select: (uids: number[]) => void;
  /** the build as a document (lib/doc), loading one, and its share link */
  doc: () => BuildDoc;
  load: (doc: unknown) => Promise<void>;
  shareUrl: () => Promise<string>;
  library: () => { id: string; tier: string; name: string; parts: number; top: string[]; raw: { part: string; matrix: number[] }[] }[];
  store: () => unknown;
  /** isolate the given parts (default: the selection) with the rest hidden or see-through; null exits */
  isolate: (mode: "hide" | "ghost" | null, uids?: number[]) => void;
  isolateState: { mode: "hide" | "ghost"; uids: number[]; prev: Record<number, Look> } | null;
  /** the account side: who is signed in, their builds, and the account build on screen */
  cloud: () => unknown;
  /** running the build (design 2.8) */
  run: RunHook;
  /** library entry `item` offered on library entry `target` placed alone (lib/build3d interfaceReport) */
  interfaceSweep: (target: string, item: string) => Promise<unknown>;
  runState: { active: boolean; playing: boolean; ok: boolean; error: string | null; rpm: number; reversed: boolean; maxRpm: number; ends: RunEnds | null };
}

export interface RunHookOpts {
  input?: { uid: number; body?: string };
  w?: number[];
  hold?: string[];
}

export interface RunHook {
  plan: (opts?: RunHookOpts) => unknown;
  start: (opts?: RunHookOpts) => void;
  pause: () => void;
  stop: () => void;
  set: (o: { rpm?: number; max?: number; reversed?: boolean; input?: { uid: number; body?: string } }) => void;
  step: (theta: number) => void;
  pose: () => { uid: number; body: string; m: number[] }[];
  theta: () => number;
  /** the speed the scene animates at (what the slider sets), and moving the run on by `seconds` exactly as frames do */
  speed: () => { rpm: number; dir: number } | null;
  advance: (seconds: number) => number;
  frameMs: () => number | null;
  frameStats: () => unknown;
  residual: () => { maxDiff: number; extras: number };
}

export function makeTestHook(c: TestHookContext) {
  const sc = () => c.sceneRef.current;
  return {
    state: () => {
      const s = sc();
      return {
      placed: c.placedRef.current.map((p) => ({
        uid: p.uid,
        partId: p.partId,
        group: p.group,
        custom: p.custom?.length ?? null,
        pos: new THREE.Vector3().setFromMatrixPosition(p.matrix).toArray(),
        m: p.matrix.elements.map((e) => Math.round(e * 1000) / 1000),
      })),
      colliding: c.colliding,
      mates: c.mates,
      look: c.look,
      checking: c.checking,
      selected: c.selected,
      isolate: c.isolateState,
      run: { ...c.runState, theta: s?.runTheta() ?? 0, running: !!s?.running },
      pending: c.pending ? c.pending.item.label : null,
      adjust: c.adjust ? { which: c.adjust.which, rot: c.adjust.rot, uids: c.adjust.uids, ...(c.adjustInfo ?? {}) } : null,
      jointPins: c.jointPins,
      pinsNeeded: c.pinsNeeded,
      jointShaft: c.jointShaft,
      vetted: c.pending ? !!c.pending.vetted : null,
      hoverMarker: c.hoverMarker,
      preview: c.previewRef.current,
      addPreview: c.addPreviewRef.current,
      hover: c.hover,
      tree: nested(c.tree),
      open: [...c.open],
      markers: (s?.markerScreen() ?? []).map((m, i) => ({
        ...m,
        type: s!.markers[i].type,
        on: c.pending?.cands[i]?.target.partId ?? null,
        conn: c.pending?.cands[i]?.target.def.id ?? null,
        stop: c.pending?.cands[i]?.target.def.stop ?? null,
      })),
      canvas: (() => {
        const r = s?.renderer.domElement.getBoundingClientRect();
        return r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
      })(),
      };
    },
    /** load raw placements (row-major 4x4, mm), ungrouped: used to check official scenes */
    loadRaw: c.loadRaw,
    fit: () => sc()?.fit(),
    select: c.select,
    pick: (x: number, y: number) => sc()?.pick(x, y) ?? null,
    meshes: () =>
      Object.fromEntries(
        [...(sc()?.meshes ?? new Map<number, THREE.Mesh>()).entries()].map(([u, m]) => {
          const mat = m.material as THREE.MeshStandardMaterial;
          return [u, { visible: m.visible, look: String(m.userData.look ?? "solid"), opacity: mat.opacity, emissive: mat.emissive.getHexString(), glow: mat.emissiveIntensity, color: mat.color.getHexString(), partColor: String(m.userData.color ?? "") }];
        }),
      ),
    /** the ghost of what a click would place */
    previewMeshes: () => (sc()?.previewMeshes() ?? []).map((m) => ({ visible: m.visible, opacity: (m.material as THREE.MeshStandardMaterial).opacity })),
    /** the solid copies of what an Add button would add */
    addPreviewMeshes: () =>
      (sc()?.addPreviewMeshes() ?? []).map((m) => {
        const mat = m.material as THREE.MeshStandardMaterial;
        return { visible: m.visible, opacity: mat.opacity, transparent: mat.transparent, color: mat.color.getHexString(), glow: mat.emissiveIntensity, m: m.matrix.elements.map((e) => Math.round(e * 1000) / 1000) };
      }),
    previewAdd: c.previewAdd,
    /** hidden parts drawn see-through because they are hovered */
    revealMeshes: () => (sc()?.revealMeshes() ?? []).map((m) => ({ visible: m.visible, opacity: (m.material as THREE.MeshStandardMaterial).opacity })),
    hoverAt: c.hoverAt,
    doc: c.doc,
    load: c.load,
    shareUrl: c.shareUrl,
    library: c.library,
    store: c.store,
    isolate: c.isolate,
    cloud: c.cloud,
    run: c.run,
    interfaceSweep: c.interfaceSweep,
    expandAll: c.expandAll,
    collapseAll: c.collapseAll,
    group: c.group,
    dissolve: c.dissolve,
    colors: () => [...(sc()?.meshes.values() ?? [])].map((m) => (m.material as THREE.MeshStandardMaterial).color.getHexString()),
    view: (x: number, y: number, z: number) => {
      const s = sc();
      if (!s) return;
      const d = s.camera.position.distanceTo(s.controls.target);
      s.camera.position.copy(s.controls.target).addScaledVector(new THREE.Vector3(x, y, z).normalize(), d);
      s.controls.update();
      s.touch();
    },
  };
}
