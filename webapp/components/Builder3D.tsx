"use client";
// Free-form 3D build tool. Pick a part or a ready-made group in the tray; every
// free connector in the build that it fits lights up; click one and the part
// snaps there. Parts that run into each other turn red. All joining rules live
// in lib/build3d (connectors) and lib/collide (intersection check); this file is
// the scene and the controls.
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { acceleratedRaycast } from "three-mesh-bvh";
import {
  candidates,
  closestTo,
  connKey,
  familyOf,
  findMates,
  makeItem,
  mateOptions,
  matchingConnector,
  matrixFromRowMajor,
  missingPins,
  optionsFor,
  settleSpin,
  toWorld,
  worldConnectors,
  type Candidate,
  type ConnectorDef,
  type ConnectorType,
  type CustomShaft,
  type ModuleDef,
  type PendingItem,
  type PendingPart,
  type Placed,
  type WorldConn,
} from "@/lib/build3d";
import { findCollisions, makeSolid, type Body, type Solid } from "@/lib/collide";
import { lengthLimits, SHAFT_TEMPLATES, shaftFileName, stretchShaft, zRange } from "@/lib/shaft";
import { downloadBlob, readStl, soupToGeometry, writeStl, type Soup } from "@/lib/stl";
import { makeZip } from "@/lib/zip";

export interface TrayPart {
  id: string;
  name: string;
  group: string;
  file: string | null;
  color: string;
  /** part frame bounds [min, max], mm */
  bbox: number[][];
  connectors: ConnectorDef[];
}

interface Props {
  parts: Record<string, TrayPart>;
  types: Record<string, ConnectorType>;
  modules: ModuleDef[];
  groups: string[];
}

const MARKER_COLOR: Record<string, number> = {
  shaft5: 0xffb020,
  "pin-short": 0x35d07f,
  "pin-long": 0x19c2d8,
  "pin-short-pattern": 0xc084fc,
  "pin-long-pattern": 0xf472b6,
};
const RED = new THREE.Color("#e5484d");
/** how a placed part is drawn: normal, see-through, or not at all */
export type Look = "solid" | "ghost" | "hidden";
const GHOST_OPACITY = 0.22;

// ---------------------------------------------------------------- geometry
interface Loaded {
  geometry: THREE.BufferGeometry;
  solid: Solid;
  soup: Soup;
}
const loadCache = new Map<string, Promise<Loaded>>();
const soupCache = new Map<string, Promise<Soup>>();

function loadSoup(url: string): Promise<Soup> {
  let p = soupCache.get(url);
  if (!p) {
    p = fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`${url}: ${r.status}`))))
      .then(readStl);
    soupCache.set(url, p);
  }
  return p;
}

function finish(soup: Soup): Loaded {
  const geometry = soupToGeometry({ positions: soup.positions.slice() });
  const solid = makeSolid(geometry);
  geometry.computeBoundingSphere();
  return { geometry, solid, soup };
}

function shaftTemplate(c: CustomShaft) {
  const t = SHAFT_TEMPLATES.find((x) => x.baseId === c.baseId)!;
  const opt = t.options.find((o) => o.id === c.optionId) ?? t.options[0];
  return { t, opt };
}

const geoKey = (p: { file: string; custom?: CustomShaft }) =>
  p.custom ? `custom:${p.custom.baseId}:${p.custom.optionId}:${p.custom.length}` : p.file;

function loadGeometry(p: { file: string; custom?: CustomShaft }): Promise<Loaded> {
  const key = geoKey(p);
  let l = loadCache.get(key);
  if (!l) {
    if (p.custom) {
      const { t, opt } = shaftTemplate(p.custom);
      const len = p.custom.length;
      l = loadSoup(t.url).then((s) => finish(stretchShaft(s, t, opt, len)));
    } else {
      l = loadSoup(p.file).then(finish);
    }
    loadCache.set(key, l);
  }
  return l;
}

/** Connectors of a stretched shaft: each one moves exactly as the mesh around it does. */
function stretchConnectors(defs: ConnectorDef[], c: CustomShaft, soup: Soup): ConnectorDef[] {
  const { t, opt } = shaftTemplate(c);
  const [lo, hi] = zRange(soup.positions);
  const per = (c.length - (hi - lo)) / opt.bands.length;
  const cuts = opt.bands.map(([a, b]) => (a + b) / 2);
  const mapZ = (z: number) => z + cuts.filter((x) => z > x).length * per - lo;
  void t;
  return defs.map((d) => ({
    ...d,
    pos: [d.pos[0], d.pos[1], mapZ(d.pos[2])],
    length: d.type === "shaft5" && d.length ? Math.round((d.length + c.length - (hi - lo)) * 100) / 100 : d.length,
  }));
}

// ---------------------------------------------------------------- scene
interface Marker {
  pos: THREE.Vector3;
  type: string;
  mesh: THREE.Mesh;
}

class BuildScene {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(40, 1, 1, 5000);
  controls: OrbitControls;
  /** Z-up build frame inside three's Y-up world */
  root = new THREE.Group();
  markerRoot = new THREE.Group();
  meshes = new Map<number, THREE.Mesh>();
  markers: Marker[] = [];
  grid = new THREE.GridHelper(400, 40, 0x3a3f4b, 0x262a33);
  private raycaster = new THREE.Raycaster();
  private dirty = true;
  private raf = 0;
  private ro: ResizeObserver;

  constructor(private el: HTMLDivElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0x15171c);
    el.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.style.touchAction = "none";
    this.root.rotation.x = -Math.PI / 2;
    this.scene.add(this.root);
    this.root.add(this.markerRoot);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x60656f, 1.2));
    for (const [x, y, z, i] of [[1, 1.2, 1, 1.3], [-1, 0.4, -1, 0.5], [0.2, -1, -0.3, 0.7]] as const) {
      const d = new THREE.DirectionalLight(0xffffff, i);
      d.position.set(x, y, z);
      this.scene.add(d);
    }
    this.grid.position.y = -0.05;
    this.scene.add(this.grid);
    this.camera.position.set(170, 130, 190);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.addEventListener("change", () => (this.dirty = true));
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(el);
    this.resize();
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      this.controls.update();
      if (this.dirty) {
        this.dirty = false;
        this.renderer.render(this.scene, this.camera);
      }
    };
    loop();
  }

  touch() {
    this.dirty = true;
  }

  resize() {
    const w = this.el.clientWidth || 300, h = this.el.clientHeight || 300;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  setPart(p: Placed, l: Loaded, color: string) {
    let m = this.meshes.get(p.uid);
    if (!m) {
      m = new THREE.Mesh(l.geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05 }));
      m.raycast = acceleratedRaycast;
      m.matrixAutoUpdate = false;
      m.userData.uid = p.uid;
      this.meshes.set(p.uid, m);
      this.root.add(m);
    }
    if (m.geometry !== l.geometry) m.geometry = l.geometry;
    m.userData.color = color;
    m.matrix.copy(p.matrix);
    m.matrixWorldNeedsUpdate = true;
    this.dirty = true;
  }

  /** the grid sits under the lowest point of the build */
  setFloor(z: number) {
    this.grid.position.y = (Number.isFinite(z) ? z : 0) - 0.05;
    this.dirty = true;
  }

  removeMissing(keep: Set<number>) {
    for (const [uid, m] of this.meshes) {
      if (!keep.has(uid)) {
        this.root.remove(m);
        (m.material as THREE.Material).dispose();
        this.meshes.delete(uid);
      }
    }
    this.dirty = true;
  }

  paint(selected: Set<number>, colliding: Set<number>, look: Record<number, Look> = {}) {
    for (const [uid, m] of this.meshes) {
      const mat = m.material as THREE.MeshStandardMaterial;
      const lk = look[uid] ?? "solid";
      m.visible = lk !== "hidden";
      m.userData.look = lk;
      const ghost = lk === "ghost";
      if (mat.transparent !== ghost) {
        mat.transparent = ghost;
        mat.needsUpdate = true;
      }
      mat.opacity = ghost ? GHOST_OPACITY : 1;
      mat.depthWrite = !ghost;
      m.renderOrder = ghost ? 1 : 0;
      if (colliding.has(uid)) mat.color.copy(RED);
      else mat.color.set(m.userData.color as string);
      mat.emissive.set(selected.has(uid) ? 0x1f4fd8 : 0x000000);
      mat.emissiveIntensity = selected.has(uid) ? 0.55 : 0;
    }
    this.dirty = true;
  }

  setMarkers(list: { pos: THREE.Vector3; type: string; active?: boolean }[]) {
    for (const m of this.markers) {
      this.markerRoot.remove(m.mesh);
      m.mesh.geometry.dispose();
      (m.mesh.material as THREE.Material).dispose();
    }
    this.markers = list.map((c) => {
      const pattern = c.type.endsWith("pattern");
      const g = pattern ? new THREE.OctahedronGeometry(4.2) : new THREE.SphereGeometry(c.type === "shaft5" ? 3.6 : 2.6, 16, 12);
      const mesh = new THREE.Mesh(
        g,
        new THREE.MeshBasicMaterial({
          color: MARKER_COLOR[c.type] ?? 0xffffff,
          depthTest: false,
          transparent: true,
          opacity: c.active ? 1 : 0.85,
        }),
      );
      mesh.renderOrder = 999;
      mesh.position.copy(c.pos);
      if (c.active) mesh.scale.setScalar(1.4);
      this.markerRoot.add(mesh);
      return { pos: c.pos, type: c.type, mesh };
    });
    this.dirty = true;
  }

  /** marker positions on screen (CSS px inside the canvas) */
  markerScreen(): { x: number; y: number; depth: number }[] {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.scene.updateMatrixWorld(true);
    return this.markers.map((m) => {
      const v = m.pos.clone().applyMatrix4(this.root.matrixWorld).project(this.camera);
      return { x: ((v.x + 1) / 2) * rect.width, y: ((1 - v.y) / 2) * rect.height, depth: v.z };
    });
  }

  pick(clientX: number, clientY: number): { marker: number } | { uid: number } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const x = clientX - rect.left, y = clientY - rect.top;
    const reach = Math.max(18, Math.min(30, rect.width / 22));
    let best = -1, bestD = Infinity;
    this.markerScreen().forEach((s, i) => {
      if (s.depth > 1) return;
      const d = Math.hypot(s.x - x, s.y - y);
      if (d < reach && d < bestD) {
        best = i;
        bestD = d;
      }
    });
    if (best >= 0) return { marker: best };
    this.raycaster.setFromCamera(new THREE.Vector2((x / rect.width) * 2 - 1, -(y / rect.height) * 2 + 1), this.camera);
    // hidden parts can't be hit; a see-through part is only hit when no solid part is under the pointer
    const hits = this.raycaster.intersectObjects([...this.meshes.values()].filter((m) => m.visible), false);
    const hit = hits.find((h) => h.object.userData.look !== "ghost") ?? hits[0];
    return hit ? { uid: hit.object.userData.uid as number } : null;
  }

  fit() {
    this.scene.updateMatrixWorld(true);
    const box = new THREE.Box3();
    const anyShown = [...this.meshes.values()].some((o) => o.visible);
    for (const m of this.meshes.values()) {
      if (anyShown && !m.visible) continue;
      m.geometry.computeBoundingBox();
      box.union(m.geometry.boundingBox!.clone().applyMatrix4(m.matrix).applyMatrix4(this.root.matrixWorld));
    }
    if (box.isEmpty()) return;
    const c = box.getCenter(new THREE.Vector3());
    const r = Math.max(30, box.getSize(new THREE.Vector3()).length() / 2);
    const t = Math.tan((this.camera.fov / 2) * (Math.PI / 180));
    const dist = (r / t / Math.min(1, this.camera.aspect)) * 1.15;
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    this.camera.position.copy(c).addScaledVector(dir, dist);
    this.camera.near = Math.max(0.5, dist / 200);
    this.camera.far = dist * 20;
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(c);
    this.controls.update();
    this.dirty = true;
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

// ---------------------------------------------------------------- component
interface Pending {
  item: PendingItem;
  cands: Candidate[];
  /** parts taken out of the build while they are being moved */
  stash?: Placed[];
  sticky: boolean;
}
interface Adjust {
  target: WorldConn;
  cand: Candidate;
  item: PendingItem;
  which: number;
  rot: number;
  uids: number[];
}

let nextUid = 1;
let nextGroup = 1;

const btn = "rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/80 hover:border-white/40 hover:text-white disabled:opacity-40 disabled:hover:border-white/15";
const btnMain = "rounded-lg bg-[#4659BD] px-3 py-1.5 text-sm font-medium text-white hover:bg-[#5568cf] disabled:opacity-40";

function Pic({ id, className = "h-12 w-12" }: { id: string; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={`/previews/parts/${id}.webp`} alt="" loading="lazy" draggable={false} className={`${className} shrink-0 select-none object-contain`} />
  );
}

const LOOKS: { lk: Look; label: string; icon: ReactNode }[] = [
  {
    lk: "solid",
    label: "Shown",
    icon: (
      <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
    ),
  },
  {
    lk: "ghost",
    label: "Transparent",
    icon: (
      <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="3 2.5">
        <rect x="4" y="4" width="16" height="16" rx="3" />
      </svg>
    ),
  },
  {
    lk: "hidden",
    label: "Hidden",
    icon: (
      <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M2 12s3.5-7 10-7c2 0 3.7.6 5.1 1.5M22 12s-3.5 7-10 7c-2 0-3.7-.6-5.1-1.5" />
        <path d="M3 3l18 18" />
      </svg>
    ),
  },
];

/** Shown / Transparent / Hidden; value null means the parts differ */
function LookSwitch({ value, onChange, compact = false, className = "", testid }: { value: Look | null; onChange: (lk: Look) => void; compact?: boolean; className?: string; testid: string }) {
  return (
    <div role="group" aria-label="Visibility" className={`${compact ? "inline-flex" : "flex w-full"} overflow-hidden rounded-lg border border-white/15 ${className}`} data-testid={testid} data-value={value ?? "mixed"}>
      {LOOKS.map(({ lk, label, icon }) => (
        <button
          key={lk}
          title={label}
          aria-label={label}
          aria-pressed={value === lk}
          onClick={() => onChange(lk)}
          data-testid={`${testid}-${lk}`}
          className={`flex items-center justify-center ${compact ? "px-1.5 py-1" : "min-w-0 flex-1 flex-col gap-0.5 px-1 py-1.5 text-xs"} ${
            value === lk ? "bg-[#4659BD] text-white" : "text-white/60 hover:bg-white/10 hover:text-white"
          } ${lk !== "solid" ? "border-l border-white/15" : ""}`}
        >
          {icon}
          {!compact && label}
        </button>
      ))}
    </div>
  );
}

export default function Builder3D({ parts, types, modules, groups }: Props) {
  const holder = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<BuildScene | null>(null);
  const [placed, setPlaced] = useState<Placed[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [adjust, setAdjust] = useState<Adjust | null>(null);
  const [colliding, setColliding] = useState<[number, number][]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [tab, setTab] = useState("Groups");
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
  /** the shared look of these parts, or null when they differ */
  const lookOf = (uids: number[]): Look | null => {
    const set = new Set(uids.map((u) => look[u] ?? "solid"));
    return set.size === 1 ? [...set][0] : null;
  };
  const loaded = useRef(new Map<string, Loaded>());
  const [, bump] = useState(0);
  const placedRef = useRef(placed);
  placedRef.current = placed;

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

  useEffect(() => {
    sceneRef.current?.paint(new Set(selected), collidingSet, look);
  });

  // ---- markers
  const markerList = useMemo(() => {
    if (pending) return pending.cands.map((c) => ({ pos: c.target.pos, type: c.target.def.type }));
    if (showAll) {
      return placed.flatMap((p) =>
        worldConnectors(p)
          .filter((w) => !mates.used.has(connKey(w.owner, w.def.id)))
          .map((w) => ({ pos: w.pos, type: w.def.type })),
      );
    }
    return [];
  }, [pending, showAll, placed, mates]);
  useEffect(() => {
    sceneRef.current?.setMarkers(markerList);
  }, [markerList]);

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
    (item: PendingItem, sticky = false) => {
      setAdjust(null);
      setNotice(null);
      const cur = placedRef.current;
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
      const cands = candidates(cur, findMates(cur, types).used, item, types);
      if (!cands.length) {
        setNotice(`Nothing free in the build fits ${item.label}.`);
        setPending(null);
        return;
      }
      setSelected([]);
      setPending({ item, cands, sticky });
    },
    [place, types, parts],
  );

  const pickTray = (id: string) => {
    const p = partOf(id);
    if (!p) return;
    const pin = p.connectors.length > 0 && p.connectors.every((c) => c.type.startsWith("pin-") && c.gender === "male");
    begin(makeItem(id, [p], types), pin);
  };

  const pickModule = (m: ModuleDef) => {
    const ps: PendingPart[] = [];
    for (const mp of m.parts) {
      const p = partOf(mp.part);
      if (!p) continue;
      const local = matrixFromRowMajor(mp.matrix);
      const inv = local.clone().invert();
      ps.push({
        ...p,
        local,
        spin: mp.spin && {
          key: mp.spin.key,
          origin: new THREE.Vector3(...mp.spin.origin).applyMatrix4(inv),
          dir: new THREE.Vector3(...mp.spin.dir).transformDirection(inv),
        },
      });
    }
    if (ps.length) begin(makeItem(m.name, ps, types, m.name));
  };

  const clickMarker = (i: number) => {
    if (!pending) return;
    const cand = pending.cands[i];
    // start with the fit that joins the most connectors (a shaft that also lands in its
    // socket beats a bare face-to-face fit); Rotate and Other connector step through the rest
    const cur = placedRef.current;
    const uids = pending.item.parts.map((q) => q.uid ?? nextUid++);
    const item = { ...pending.item, parts: pending.item.parts.map((q, k) => ({ ...q, uid: uids[k] })) };
    const group = pending.item.parts.length > 1 && pending.item.parts[0].uid === undefined ? nextGroup++ : null;
    const build = (frame: THREE.Matrix4) => {
      const made = place(item, frame).map((m, k) =>
        pending.item.parts[k].uid === undefined ? { ...m, group, groupName: pending.item.groupName } : m,
      );
      return settleSpin([...cur, ...made], new Set(uids));
    };
    let best: { next: Placed[]; which: number; rot: number; score: number } | null = null;
    let tried = 0;
    for (let which = 0; which < cand.conns.length && tried < 12; which++) {
      const opts = optionsFor(cand, which, pending.item, types);
      for (let rot = 0; rot < opts.length && tried < 12; rot++, tried++) {
        const next = build(opts[rot]);
        const score = cur.length > 60 ? 0 : findMates(next, types).pairs.filter((m) => uids.includes(m.a.owner) !== uids.includes(m.b.owner)).length;
        if (!best || score > best.score) best = { next, which, rot, score };
      }
    }
    if (!best) return;
    const next = best.next;
    const made = next.filter((m) => uids.includes(m.uid));
    setPlaced(next);
    setSelected(made.map((m) => m.uid));
    setAdjust({ target: cand.target, cand, item: pending.item, which: best.which, rot: best.rot, uids });
    if (pending.sticky && !pending.stash) {
      const fresh = makeItem(pending.item.label, pending.item.parts, types, pending.item.groupName);
      const cands = candidates(next, findMates(next, types).used, fresh, types);
      setPending(cands.length ? { item: fresh, cands, sticky: true } : null);
    } else {
      setPending(null);
    }
  };

  const reAdjust = (which: number, rot: number) => {
    if (!adjust) return;
    const opts = optionsFor(adjust.cand, which, adjust.item, types);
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
    const opts = optionsFor(adjust.cand, adjust.which, adjust.item, types);
    return { turns: opts.length, ends: adjust.cand.conns.length };
  }, [adjust, types]);

  // ---- selection helpers
  const selParts = useMemo(() => placed.filter((p) => selected.includes(p.uid)), [placed, selected]);
  const single = selParts.length === 1 ? selParts[0] : null;

  const clickPart = (uid: number) => {
    const p = placedRef.current.find((x) => x.uid === uid);
    if (!p) return;
    setAdjust((a) => (a && a.uids.includes(uid) ? a : null));
    const members = p.group !== null ? placedRef.current.filter((x) => x.group === p.group).map((x) => x.uid) : [uid];
    // first click takes the whole group, a second click on a part narrows to it
    setSelected((cur) => (members.length > 1 && !(cur.length === members.length && cur.includes(uid)) ? members : [uid]));
  };

  const remove = () => {
    if (!selected.length) return;
    setPlaced((cur) => cur.filter((p) => !selected.includes(p.uid)));
    setSelected([]);
    setAdjust(null);
  };

  const startMove = () => {
    if (!selParts.length) return;
    const rest = placed.filter((p) => !selected.includes(p.uid));
    if (!rest.length) {
      setNotice("There is nothing else in the build to attach this to.");
      return;
    }
    const inv = selParts[0].matrix.clone().invert();
    const item = makeItem(
      selParts.length > 1 ? (selParts[0].groupName ?? "group") : selParts[0].partId,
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
    const cands = candidates(rest, findMates(rest, types).used, item, types);
    if (!cands.length) {
      setNotice("Nothing free in the build fits this selection.");
      return;
    }
    setAdjust(null);
    setPlaced(rest);
    setPending({ item, cands, stash: selParts, sticky: false });
    setSelected([]);
  };

  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const cancelPending = useCallback(() => {
    const p = pendingRef.current;
    if (!p) return;
    if (p.stash) {
      const back = p.stash;
      setPlaced((cur) => [...cur.filter((c) => !back.some((b) => b.uid === c.uid)), ...back]);
    }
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
  const addPins = () => {
    const made: Placed[] = [];
    for (const m of pinsNeeded) {
      const pinId = types[`${m.type}-pattern`]?.pin;
      const pp = pinId ? partOf(pinId) : null;
      const end = pp?.connectors.find((c) => c.type === m.type && c.gender === "male");
      if (!pp || !end) continue;
      const opts = mateOptions(m.socket, end, types, "pin");
      if (opts.length) made.push({ uid: nextUid++, partId: pp.partId, file: pp.file, matrix: opts[0], group: null, connectors: pp.connectors });
    }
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

  // ---- pointer: a tap picks, a drag orbits
  const down = useRef<{ x: number; y: number; t: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    down.current = { x: e.clientX, y: e.clientY, t: Date.now() };
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = down.current;
    down.current = null;
    if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6 || Date.now() - d.t > 600) return;
    const hit = sceneRef.current?.pick(e.clientX, e.clientY);
    if (!hit) {
      if (!pending) {
        setSelected([]);
        setAdjust(null);
      }
      return;
    }
    if ("marker" in hit) {
      if (pending) clickMarker(hit.marker);
    } else if (!pending) clickPart(hit.uid);
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (e.key === "Escape") cancelPending();
      if ((e.key === "Delete" || e.key === "Backspace") && selected.length && !pending) remove();
      if (e.key.toLowerCase() === "r" && adjust) reAdjust(adjust.which, adjust.rot + 1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  // ---- test hook
  useEffect(() => {
    const w = window as unknown as { __gfBuild?: unknown };
    w.__gfBuild = {
      state: () => ({
        placed: placedRef.current.map((p) => ({
          uid: p.uid,
          partId: p.partId,
          group: p.group,
          custom: p.custom?.length ?? null,
          pos: new THREE.Vector3().setFromMatrixPosition(p.matrix).toArray(),
          m: p.matrix.elements.map((e) => Math.round(e * 1000) / 1000),
        })),
        colliding,
        look,
        checking,
        selected,
        pending: pending ? pending.item.label : null,
        adjust: adjust ? { which: adjust.which, rot: adjust.rot } : null,
        markers: (sceneRef.current?.markerScreen() ?? []).map((s, i) => ({
          ...s,
          type: sceneRef.current!.markers[i].type,
          on: pending?.cands[i]?.target.partId ?? null,
          conn: pending?.cands[i]?.target.def.id ?? null,
          stop: pending?.cands[i]?.target.def.stop ?? null,
        })),
        canvas: (() => {
          const r = sceneRef.current?.renderer.domElement.getBoundingClientRect();
          return r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
        })(),
      }),
      /** load raw placements (row-major 4x4, mm), ungrouped: used to check official scenes */
      loadRaw: (list: { part: string; matrix: number[] }[]) => {
        const made: Placed[] = [];
        for (const it of list) {
          const p = partOf(it.part);
          if (p) made.push({ uid: nextUid++, partId: p.partId, file: p.file, matrix: matrixFromRowMajor(it.matrix), group: null, connectors: p.connectors });
        }
        fitNext.current = true;
        setPending(null);
        setAdjust(null);
        setSelected([]);
        setPlaced(made);
      },
      fit: () => sceneRef.current?.fit(),
      select: (uids: number[]) => {
        setAdjust(null);
        setSelected(uids);
      },
      pick: (x: number, y: number) => sceneRef.current?.pick(x, y) ?? null,
      meshes: () => Object.fromEntries([...(sceneRef.current?.meshes ?? new Map()).entries()].map(([u, m]) => [u, { visible: m.visible, opacity: (m.material as THREE.MeshStandardMaterial).opacity }])),
      colors: () => [...(sceneRef.current?.meshes.values() ?? [])].map((m) => (m.material as THREE.MeshStandardMaterial).color.getHexString()),
      view: (x: number, y: number, z: number) => {
        const s = sceneRef.current;
        if (!s) return;
        const d = s.camera.position.distanceTo(s.controls.target);
        s.camera.position.copy(s.controls.target).addScaledVector(new THREE.Vector3(x, y, z).normalize(), d);
        s.controls.update();
        s.touch();
      },
    };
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

  const selLabel = single
    ? `${single.partId}${single.custom ? `, ${single.custom.length} mm` : ""}`
    : selParts.length
      ? `${selParts[0].groupName ?? "Group"} (${selParts.length} parts)`
      : null;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[17rem_minmax(0,1fr)_17rem]" data-testid="builder">
      {/* scene */}
      <div className="order-1 min-w-0 lg:order-2">
        <div
          ref={holder}
          data-testid="build-canvas"
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          className="relative h-[52vh] min-h-[320px] w-full overflow-hidden rounded-xl bg-[#15171c] lg:h-[70vh]"
        >
          {!placed.length && !pending && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-6 text-center text-sm text-white/45">
              Pick a group or a part to start. It goes in the middle.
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
          {checking && <div className="absolute bottom-2 right-2 z-10 rounded bg-black/50 px-2 py-1 text-xs text-white/60">Checking fit...</div>}
        </div>

        <div className="mt-3 min-h-[2.5rem] space-y-2 text-sm" aria-live="polite">
          {pending && (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-white/15 bg-white/5 px-3 py-2" data-testid="pending-bar">
              <span className="text-white/80">
                {pending.stash ? "Moving" : "Placing"} <b className="text-white">{pending.item.label}</b>. Click a highlighted spot ({pending.cands.length}).
              </span>
              <button className={btn} onClick={cancelPending} data-testid="cancel">
                {pending.sticky && !pending.stash ? "Done" : "Cancel"}
              </button>
            </div>
          )}
          {adjust && adjustInfo && !pending && (adjustInfo.turns > 1 || adjustInfo.ends > 1) && (
            <div className="flex flex-wrap items-center gap-2 lg:hidden" data-testid="adjust-bar">
              <button className={btnMain} disabled={adjustInfo.turns < 2} onClick={() => reAdjust(adjust.which, adjust.rot + 1)}>
                Rotate ({(adjust.rot % adjustInfo.turns) + 1}/{adjustInfo.turns})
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
              <button className="text-white/50 hover:text-white" onClick={() => setNotice(null)} aria-label="Dismiss">
                x
              </button>
            </div>
          )}
        </div>
      </div>

      {/* tray */}
      <div className="order-2 min-w-0 lg:order-1" data-testid="tray">
        <div className="flex gap-2 overflow-x-auto pb-2 text-xs lg:flex-wrap lg:overflow-visible">
          {["Groups", "All", ...groups].map((g) => (
            <button
              key={g}
              onClick={() => setTab(g)}
              className={`shrink-0 rounded-full px-3 py-1 ${g === tab ? "bg-[#4659BD] text-white" : "border border-white/15 text-white/60 hover:text-white"}`}
            >
              {g}
            </button>
          ))}
        </div>
        {tab !== "Groups" && (
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search parts"
            aria-label="Search parts"
            className="mb-2 mt-1 w-full rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-sm text-white placeholder:text-white/35 focus:border-white/40 focus:outline-none"
          />
        )}
        <div className="flex gap-2 overflow-x-auto pb-2 lg:max-h-[62vh] lg:flex-col lg:overflow-y-auto lg:overflow-x-hidden lg:pr-1">
          {tab === "Groups"
            ? modules.map((m) => (
                <button
                  key={m.id}
                  onClick={() => pickModule(m)}
                  data-testid={`tray-group-${m.id}`}
                  className={`flex w-44 shrink-0 items-center gap-2 rounded-lg border px-2 py-2 text-left lg:w-full ${
                    pending?.item.label === m.name ? "border-[#7f8cff] bg-[#4659BD]/30" : "border-white/10 bg-white/5 hover:border-white/30"
                  }`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/previews/groups/${m.id}.webp`} alt="" loading="lazy" draggable={false} className="h-12 w-12 shrink-0 select-none object-contain" />
                  <span className="min-w-0">
                    <span className="block text-sm text-white">{m.name}</span>
                    <span className="block text-xs text-white/45">{m.blurb}</span>
                  </span>
                </button>
              ))
            : trayParts.map((p) => (
                <button
                  key={p.id}
                  onClick={() => pickTray(p.id)}
                  data-testid={`tray-part-${p.id}`}
                  title={p.connectors.length ? p.name : `${p.name}: no connectors found yet`}
                  className={`flex w-40 shrink-0 items-center gap-2 rounded-lg border px-2 py-1.5 text-left lg:w-full ${
                    pending?.item.label === p.id ? "border-[#7f8cff] bg-[#4659BD]/30" : "border-white/10 bg-white/5 hover:border-white/30"
                  } ${p.connectors.length ? "" : "opacity-50"}`}
                >
                  <Pic id={p.id} className="h-10 w-10" />
                  <span className="min-w-0">
                    <span className="block font-mono text-xs text-white">{p.id}</span>
                    <span className="block truncate text-xs text-white/45">{p.name}</span>
                  </span>
                </button>
              ))}
        </div>
      </div>

      {/* panel */}
      <div className="order-3 min-w-0 space-y-4 text-sm" data-testid="panel">
        <section className="rounded-xl border border-white/10 bg-white/5 p-3" data-testid="selection">
          <h2 className="text-xs uppercase tracking-wide text-white/40">Selected</h2>
          {!selLabel && <p className="mt-2 text-white/45">Click a part in the build to select it.</p>}
          {selLabel && (
            <>
              <p className="mt-2 text-white" data-testid="selected-label">
                {selLabel}
              </p>
              {single && single.group !== null && <p className="text-xs text-white/45">Part of {single.groupName ?? "a group"}. Click it again in the view to pick the whole group.</p>}
              {!single && <p className="text-xs text-white/45">Click one part again to work on it alone.</p>}
              {adjust && adjustInfo && adjust.uids.some((u) => selected.includes(u)) && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <button className={btnMain} disabled={adjustInfo.turns < 2} onClick={() => reAdjust(adjust.which, adjust.rot + 1)} data-testid="rotate">
                    Rotate ({(adjust.rot % adjustInfo.turns) + 1}/{adjustInfo.turns})
                  </button>
                  <button className={btn} disabled={adjustInfo.ends < 2} onClick={() => reAdjust(adjust.which + 1, 0)} data-testid="other-end">
                    Other connector ({adjust.which + 1}/{adjustInfo.ends})
                  </button>
                </div>
              )}
              <LookSwitch value={lookOf(selected)} onChange={(lk) => applyLook(selected, lk)} className="mt-3" testid="look" />
              <div className="mt-3 flex flex-wrap gap-2">
                <button className={btn} onClick={startMove} data-testid="move">
                  Move
                </button>
                <button className={btn} onClick={remove} data-testid="delete">
                  Delete
                </button>
              </div>
              {single && swapChoices.length > 0 && (
                <label className="mt-3 block text-xs text-white/50">
                  Swap for
                  <select
                    className="mt-1 w-full rounded-lg border border-white/15 bg-[#1d2030] px-2 py-1.5 text-sm text-white"
                    value=""
                    onChange={(e) => e.target.value && swapTo(e.target.value)}
                    data-testid="swap"
                  >
                    <option value="">Choose a part</option>
                    {swapChoices.map((id) => (
                      <option key={id} value={id}>
                        {id} {parts[id]?.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {single && template && limits && (
                <div className="mt-3" data-testid="shaft-length">
                  <label className="block text-xs text-white/50" htmlFor="shaft-len">
                    Shaft length, mm ({limits[0]} to {limits[1]}; official {template.length})
                  </label>
                  <div className="mt-1 flex gap-2">
                    <input
                      id="shaft-len"
                      type="number"
                      step="0.5"
                      min={limits[0]}
                      max={limits[1]}
                      value={lenText}
                      onChange={(e) => setLenText(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && applyLength(Number(lenText))}
                      className="w-24 rounded-lg border border-white/15 bg-white/5 px-2 py-1.5 text-white"
                      data-testid="shaft-length-input"
                    />
                    <button className={btn} disabled={busy || !Number.isFinite(Number(lenText))} onClick={() => applyLength(Number(lenText))} data-testid="shaft-length-apply">
                      Set length
                    </button>
                  </div>
                  <p className="mt-1 text-xs text-white/40">Both ends stay as designed. The joined end stays put.</p>
                </div>
              )}
            </>
          )}
        </section>

        <section className="rounded-xl border border-white/10 bg-white/5 p-3" data-testid="parts-list">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs uppercase tracking-wide text-white/40">Parts in this build</h2>
            {placed.some((p) => look[p.uid]) && (
              <button className="text-xs text-[#9aa8ff] hover:underline" onClick={() => setLook({})} data-testid="show-all-parts">
                Show all
              </button>
            )}
          </div>
          {!rows.length && <p className="mt-2 text-white/45">Nothing yet.</p>}
          <ul className="mt-2 space-y-1">
            {rows.map((r) => (
              <li
                key={`${r.id}~${r.custom?.length ?? ""}`}
                className={`flex items-center justify-between gap-2 rounded px-1 ${r.uids.every((u) => selected.includes(u)) ? "bg-[#4659BD]/25" : ""}`}
                data-testid="parts-row"
                data-look={lookOf(r.uids) ?? "mixed"}
              >
                <span className={`min-w-0 flex-1 py-0.5 leading-tight ${lookOf(r.uids) === "hidden" ? "opacity-45" : ""}`}>
                  <Link href={`/parts/${r.id}`} className="font-mono text-xs text-[#9aa8ff] hover:underline">
                    {r.id}
                  </Link>{" "}
                  <button
                    className="inline text-left text-white/60 hover:text-white"
                    title="Select these in the build"
                    onClick={() => {
                      setAdjust(null);
                      setSelected(r.uids);
                    }}
                    data-testid="parts-row-select"
                  >
                    {r.name}
                    {r.custom ? `, ${r.custom.length} mm` : ""}
                  </button>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="text-white">x{r.qty}</span>
                  <LookSwitch value={lookOf(r.uids)} onChange={(lk) => applyLook(r.uids, lk)} compact testid="row-look" />
                </span>
              </li>
            ))}
          </ul>
          {pinsNeeded.length > 0 && (
            <div className="mt-3 rounded-lg border border-white/10 bg-white/5 p-2 text-xs text-white/60" data-testid="pins-needed">
              Joined faces still need {pinsNeeded.length} pins.
              <button className={`${btn} mt-2 block`} onClick={addPins} data-testid="add-pins">
                Add the pins
              </button>
            </div>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button className={btnMain} disabled={!rows.length || busy} onClick={download} data-testid="download">
              Download STLs (zip)
            </button>

          </div>
        </section>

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
