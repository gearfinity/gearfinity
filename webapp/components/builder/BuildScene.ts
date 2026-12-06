// The three.js scene of the build tool: meshes, markers, picking, camera.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { acceleratedRaycast } from "three-mesh-bvh";
import type { Placed } from "@/lib/build3d";
import { poseAt, type RunPlan, type RunStep } from "@/lib/kin";
import type { MechPart } from "@/lib/mech";
import { displayGeometry, type Loaded } from "./geometry";

export const MARKER_COLOR: Record<string, number> = {
  shaft5: 0xffb020,
  "pin-short": 0x35d07f,
  "pin-long": 0x19c2d8,
  "pin-short-pattern": 0xc084fc,
  "pin-long-pattern": 0xf472b6,
};
export const RED = new THREE.Color("#e5484d");
/** how a placed part is drawn: normal, see-through, or not at all */
export type Look = "solid" | "ghost" | "hidden";
export const GHOST_OPACITY = 0.22;
/** the see-through copy of what a click would place */
export const PREVIEW_OPACITY = 0.45;
/** a see-through part rises to this while the pointer is over it (in the view or the list) */
const GHOST_HOVER_OPACITY = 0.55;
/** a hidden part is drawn see-through at this while its row is hovered */
const REVEAL_OPACITY = 0.4;
/** hover tint: warm, so it reads on the grey and the blue parts and never looks like selection (blue) or a collision (red) */
const HOVER_EMISSIVE = 0xffb84d;
const SELECT_EMISSIVE = 0x1f4fd8;
/** the add preview's glow: warm, so a few small pins read against a see-through build */
const ADD_GLOW = 0xffd27a;
const ADD_GLOW_REST = 0.18;
const ADD_GLOW_FLASH = 0.6;
const ADD_GLOW_MS = 900;

/** Pooled see-through meshes that share cached geometry and are never picked. */
class Overlay {
  group = new THREE.Group();
  private pool: THREE.Mesh[] = [];
  /** opacity 1 draws the meshes solid (opaque pass, writing depth) */
  constructor(private opacity: number, private emissive: number, private emissiveIntensity: number, renderOrder: number) {
    this.group.renderOrder = renderOrder;
  }
  set(items: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4; color: string }[]) {
    while (this.pool.length < items.length) {
      const m = new THREE.Mesh(
        undefined,
        new THREE.MeshStandardMaterial({
          transparent: this.opacity < 1,
          opacity: this.opacity,
          depthWrite: this.opacity >= 1,
          roughness: 0.55,
          metalness: 0.05,
          emissive: this.emissive,
          emissiveIntensity: this.emissiveIntensity,
        }),
      );
      m.matrixAutoUpdate = false;
      m.renderOrder = this.group.renderOrder;
      m.raycast = () => {};
      this.group.add(m);
      this.pool.push(m);
    }
    this.pool.forEach((m, i) => {
      const it = items[i];
      m.visible = !!it;
      if (!it) return;
      if (m.geometry !== it.geometry) m.geometry = it.geometry;
      (m.material as THREE.MeshStandardMaterial).color.set(it.color);
      m.matrix.copy(it.matrix);
      m.matrixWorldNeedsUpdate = true;
    });
  }
  meshes() {
    return this.pool.filter((m) => m.visible);
  }
}


interface Marker {
  pos: THREE.Vector3;
  type: string;
  mesh: THREE.Mesh;
}

/** One body of a part as its own geometry (a printed core's sun and planets), cut from the part's
 *  triangle soup by its range in data/mech.json; cached per loaded geometry. */
const bodyGeoCache = new WeakMap<Loaded, Map<string, THREE.BufferGeometry>>();
function bodyGeometry(l: Loaded, id: string, start: number, count: number): THREE.BufferGeometry {
  let m = bodyGeoCache.get(l);
  if (!m) bodyGeoCache.set(l, (m = new Map()));
  let g = m.get(id);
  if (!g) {
    g = displayGeometry(l.soup.positions.slice(start * 9, (start + count) * 9));
    m.set(id, g);
  }
  return g;
}

/** What setRun needs to know about a placed part: its loaded geometry and its bodies. */
export interface RunPartInfo {
  loaded: Loaded;
  mech?: MechPart;
}

interface RunAnim {
  mesh: THREE.Mesh;
  m0: THREE.Matrix4;
  steps: RunStep[];
  uid: number;
  body: string;
}

interface RunState {
  anims: RunAnim[];
  /** body meshes added beside a part's own mesh, per uid */
  extras: Map<number, THREE.Mesh[]>;
  /** part meshes showing one body only, and the whole geometry to put back */
  swapped: { mesh: THREE.Mesh; geometry: THREE.BufferGeometry }[];
  theta: number;
  playing: boolean;
  rpm: number;
  /** +1, or -1 to turn the other way */
  dir: number;
}

export class BuildScene {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(40, 1, 1, 5000);
  controls: OrbitControls;
  /** Z-up build frame inside three's Y-up world */
  root = new THREE.Group();
  markerRoot = new THREE.Group();
  /** the ghost of what a click would place; child of root, never raycast */
  private preview = new Overlay(PREVIEW_OPACITY, SELECT_EMISSIVE, 0.25, 2);
  previewRoot = this.preview.group;
  /** what an Add pins / Add drive shaft button would add, solid in its own colours, while the
   *  pointer (or keyboard focus) is on the button; child of root, never raycast */
  private adds = new Overlay(1, ADD_GLOW, ADD_GLOW_REST, 0);
  /** when the add preview appeared: it flashes warm, then keeps a faint glow (its colour stays its own) */
  private addsT0 = 0;
  /** hidden parts shown see-through while hovered */
  private reveal = new Overlay(REVEAL_OPACITY, HOVER_EMISSIVE, 0.22, 1);
  private ring: THREE.Mesh;
  private active: number | null = null;
  meshes = new Map<number, THREE.Mesh>();
  markers: Marker[] = [];
  /** faint: it places the build, it should not compete with it */
  grid = new THREE.GridHelper(400, 40, 0x2b2f38, 0x1d2027);
  private raycaster = new THREE.Raycaster();
  private dirty = true;
  private raf = 0;
  private ro: ResizeObserver;
  private run: RunState | null = null;
  /** recent frame intervals and per-frame work while running, ms */
  private frameTimes: number[] = [];
  private workTimes: number[] = [];
  private lastFrame = 0;

  constructor(private el: HTMLDivElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    // as the configurator's R3F canvas renders: filmic tone mapping into sRGB, so highlights roll off
    // instead of clipping to white
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0x15171c);
    el.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.style.touchAction = "none";
    this.root.rotation.x = -Math.PI / 2;
    this.scene.add(this.root);
    this.root.add(this.markerRoot);
    this.root.add(this.previewRoot);
    this.root.add(this.reveal.group);
    this.root.add(this.adds.group);
    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(1, 1.35, 40),
      new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true, side: THREE.DoubleSide }),
    );
    this.ring.renderOrder = 1000;
    this.ring.visible = false;
    this.ring.raycast = () => {};
    this.markerRoot.add(this.ring);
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
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      const t0 = performance.now();
      const dt = this.lastFrame ? Math.min(0.1, (now - this.lastFrame) / 1000) : 0;
      this.lastFrame = now;
      this.controls.update();
      const playing = !!this.run?.playing;
      if (playing) this.tickRun(dt);
      if (this.glowAdds()) this.dirty = true;
      if (this.dirty) {
        this.dirty = false;
        if (this.ring.visible) {
          // the ring faces the camera
          this.root.updateMatrixWorld();
          const q = new THREE.Quaternion();
          this.root.getWorldQuaternion(q);
          this.ring.quaternion.copy(q.invert().multiply(this.camera.quaternion));
        }
        this.renderer.render(this.scene, this.camera);
        this.placeAnchor();
      }
      if (playing) {
        if (dt > 0) this.frameTimes.push(dt * 1000);
        this.workTimes.push(performance.now() - t0);
        if (this.frameTimes.length > 120) this.frameTimes.shift();
        if (this.workTimes.length > 120) this.workTimes.shift();
      }
    };
    this.raf = requestAnimationFrame(loop);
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
    if (this.run) this.setRun(null);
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
    if (this.run && [...this.meshes.keys()].some((u) => !keep.has(u))) this.setRun(null);
    for (const [uid, m] of this.meshes) {
      if (!keep.has(uid)) {
        this.root.remove(m);
        (m.material as THREE.Material).dispose();
        this.meshes.delete(uid);
      }
    }
    this.dirty = true;
  }

  /** Colours and looks. Hovered parts brighten; a hovered see-through part rises in opacity and a
   *  hovered hidden part is drawn see-through (as an overlay, so the mesh itself stays hidden). */
  paint(selected: Set<number>, colliding: Set<number>, look: Record<number, Look> = {}, hover: Set<number> = new Set()) {
    const reveal: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4; color: string }[] = [];
    for (const [uid, m] of this.meshes) {
      const mat = m.material as THREE.MeshStandardMaterial;
      const lk = look[uid] ?? "solid";
      const hov = hover.has(uid);
      m.visible = lk !== "hidden";
      m.userData.look = lk;
      const ghost = lk === "ghost";
      if (mat.transparent !== ghost) {
        mat.transparent = ghost;
        mat.needsUpdate = true;
      }
      mat.opacity = ghost ? (hov ? GHOST_HOVER_OPACITY : GHOST_OPACITY) : 1;
      mat.depthWrite = !ghost;
      m.renderOrder = ghost ? 1 : 0;
      const color = colliding.has(uid) ? "#e5484d" : (m.userData.color as string);
      if (colliding.has(uid)) mat.color.copy(RED);
      else mat.color.set(m.userData.color as string);
      const sel = selected.has(uid);
      mat.emissive.set(sel ? SELECT_EMISSIVE : hov ? HOVER_EMISSIVE : 0x000000);
      mat.emissiveIntensity = sel ? (hov ? 0.75 : 0.55) : hov ? 0.3 : 0;
      if (hov && lk === "hidden") reveal.push({ geometry: m.geometry, matrix: m.matrix, color });
      // a running core's sun and planets share the part's material; they follow its look
      for (const x of this.run?.extras.get(uid) ?? []) {
        x.visible = m.visible;
        x.userData.look = lk;
        x.renderOrder = m.renderOrder;
        if (hov && lk === "hidden") reveal.push({ geometry: x.geometry, matrix: x.matrix, color });
      }
    }
    this.reveal.set(reveal);
    this.dirty = true;
  }

  /** The see-through copy of what a click would place, or null to clear it. */
  setPreview(items: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4; color: string }[] | null) {
    this.preview.set(items ?? []);
    this.dirty = true;
  }

  previewMeshes() {
    return this.preview.meshes();
  }

  /** The parts an Add button would add, drawn solid at their final places, or null to clear. */
  setAddPreview(items: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4; color: string }[] | null) {
    const was = this.adds.meshes().length > 0;
    this.adds.set(items ?? []);
    if (!was && items?.length) this.addsT0 = performance.now();
    this.glowAdds();
    this.dirty = true;
  }

  /** the add preview's flash, easing to its resting glow; true while it is still changing */
  private glowAdds(): boolean {
    const list = this.adds.meshes();
    if (!list.length) return false;
    const t = (performance.now() - this.addsT0) / ADD_GLOW_MS;
    const k = t < 1 ? ADD_GLOW_REST + (ADD_GLOW_FLASH - ADD_GLOW_REST) * (1 - t) : ADD_GLOW_REST;
    for (const m of list) (m.material as THREE.MeshStandardMaterial).emissiveIntensity = k;
    return t < 1;
  }

  addPreviewMeshes() {
    return this.adds.meshes();
  }

  revealMeshes() {
    return this.reveal.meshes();
  }

  /** Grow and ring one marker (no rebuild); null for none. */
  setActiveMarker(i: number | null) {
    if (i !== null && !this.markers[i]) i = null;
    if (i === this.active) return;
    const prev = this.active !== null ? this.markers[this.active] : undefined;
    if (prev) {
      prev.mesh.scale.setScalar(1);
      (prev.mesh.material as THREE.MeshBasicMaterial).opacity = 0.85;
    }
    this.active = i;
    const m = i !== null ? this.markers[i] : undefined;
    if (m) {
      m.mesh.scale.setScalar(1.5);
      (m.mesh.material as THREE.MeshBasicMaterial).opacity = 1;
      m.mesh.geometry.computeBoundingSphere();
      const r = m.mesh.geometry.boundingSphere!.radius * 1.5 + 0.8;
      this.ring.position.copy(m.pos);
      this.ring.scale.setScalar(r);
      this.ring.visible = true;
    } else this.ring.visible = false;
    this.dirty = true;
  }

  setMarkers(list: { pos: THREE.Vector3; type: string; active?: boolean }[]) {
    for (const m of this.markers) {
      this.markerRoot.remove(m.mesh);
      m.mesh.geometry.dispose();
      (m.mesh.material as THREE.Material).dispose();
    }
    this.active = null;
    this.ring.visible = false;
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

  // ---- a screen point beside some parts, for controls that sit next to them
  private anchor: { uids: number[]; cb: (p: { x: number; y: number } | null) => void; last: string } | null = null;

  /** Call `cb` with the on-screen point (CSS px inside the canvas) just right of the parts'
   *  box, whenever the view or the parts move; null when they are out of view. */
  setAnchor(uids: number[] | null, cb?: (p: { x: number; y: number } | null) => void) {
    this.anchor = uids && uids.length && cb ? { uids, cb, last: "" } : null;
    this.dirty = true;
  }

  private placeAnchor() {
    const a = this.anchor;
    if (!a) return;
    const box = new THREE.Box3();
    for (const u of a.uids) {
      const m = this.meshes.get(u);
      if (m) box.expandByObject(m);
    }
    let out: { x: number; y: number } | null = null;
    if (!box.isEmpty()) {
      const rect = this.renderer.domElement.getBoundingClientRect();
      let maxX = -Infinity, minY = Infinity, maxY = -Infinity, ok = false;
      for (let i = 0; i < 8; i++) {
        const v = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(this.camera);
        if (v.z > 1) continue;
        ok = true;
        const x = ((v.x + 1) / 2) * rect.width, y = ((1 - v.y) / 2) * rect.height;
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
      if (ok) out = { x: Math.round(maxX), y: Math.round((minY + maxY) / 2) };
    }
    const key = out ? `${out.x},${out.y}` : "";
    if (key !== a.last) {
      a.last = key;
      a.cb(out);
    }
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

  /** The marker nearest the pointer on screen, within reach; -1 if none. */
  pickMarker(clientX: number, clientY: number): number {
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
    return best;
  }

  pick(clientX: number, clientY: number): { marker: number } | { uid: number } | null {
    const best = this.pickMarker(clientX, clientY);
    if (best >= 0) return { marker: best };
    const rect = this.renderer.domElement.getBoundingClientRect();
    const x = clientX - rect.left, y = clientY - rect.top;
    this.raycaster.setFromCamera(new THREE.Vector2((x / rect.width) * 2 - 1, -(y / rect.height) * 2 + 1), this.camera);
    // hidden parts can't be hit; a see-through part is only hit when no solid part is under the pointer
    const extras = [...(this.run?.extras.values() ?? [])].flat();
    const hits = this.raycaster.intersectObjects([...this.meshes.values(), ...extras].filter((m) => m.visible), false);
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

  // ---- running a build (lib/kin): body meshes, exact poses, no React state per frame

  /** Start showing a plan (theta 0, paused), or null to put every mesh back exactly. */
  setRun(plan: RunPlan | null, info?: (uid: number) => RunPartInfo | undefined) {
    const old = this.run;
    if (old) {
      for (const a of old.anims) {
        a.mesh.matrix.copy(a.m0);
        a.mesh.matrixWorldNeedsUpdate = true;
      }
      for (const { mesh, geometry } of old.swapped) mesh.geometry = geometry;
      for (const list of old.extras.values()) for (const x of list) this.root.remove(x);
      this.run = null;
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      this.resize();
    }
    this.frameTimes = [];
    this.workTimes = [];
    this.dirty = true;
    if (!plan || !plan.ok) return;
    const run: RunState = { anims: [], extras: new Map(), swapped: [], theta: 0, playing: false, rpm: old?.rpm ?? 12, dir: old?.dir ?? 1 };
    const byUid = new Map<number, typeof plan.motions>();
    for (const m of plan.motions) {
      if (!byUid.has(m.uid)) byUid.set(m.uid, []);
      byUid.get(m.uid)!.push(m);
    }
    for (const [uid, motions] of byUid) {
      const mesh = this.meshes.get(uid);
      if (!mesh) continue;
      const m0 = mesh.matrix.clone();
      const it = info?.(uid);
      const bodies = (it?.mech?.bodies ?? []).filter((b) => !b.virtual);
      const tris = it ? it.loaded.soup.positions.length / 9 : 0;
      // split only when the loaded mesh is the one the ranges describe (not a print-file fallback)
      const split = !!it && bodies.length > 1 && bodies.every((b) => b.start + b.count <= tris) && Math.max(...bodies.map((b) => b.start + b.count)) === tris;
      if (!split) {
        const main = motions.find((m) => m.body === "main") ?? motions[0];
        run.anims.push({ mesh, m0, steps: main.steps, uid, body: main.body });
        continue;
      }
      const main = bodies.find((b) => b.role === "main")!;
      run.swapped.push({ mesh, geometry: mesh.geometry });
      mesh.geometry = bodyGeometry(it!.loaded, main.id, main.start, main.count);
      const list: THREE.Mesh[] = [];
      for (const b of bodies) {
        let target = mesh;
        if (b !== main) {
          target = new THREE.Mesh(bodyGeometry(it!.loaded, b.id, b.start, b.count), mesh.material);
          target.raycast = acceleratedRaycast;
          target.matrixAutoUpdate = false;
          target.matrix.copy(m0);
          target.userData = { uid, body: b.id, color: mesh.userData.color, look: mesh.userData.look };
          target.visible = mesh.visible;
          target.renderOrder = mesh.renderOrder;
          this.root.add(target);
          list.push(target);
        }
        const mo = motions.find((m) => m.body === b.id);
        if (mo) run.anims.push({ mesh: target, m0, steps: mo.steps, uid, body: b.id });
      }
      run.extras.set(uid, list);
    }
    this.run = run;
    // small screens: fewer pixels while parts move
    if (this.el.clientWidth < 640) {
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
      this.resize();
    }
    this.applyRun();
  }

  get running() {
    return !!this.run;
  }

  setRunPlaying(playing: boolean) {
    if (this.run) this.run.playing = playing;
    this.frameTimes = [];
    this.workTimes = [];
  }

  setRunSpeed(rpm: number, dir: number) {
    if (!this.run) return;
    // reversing mid-turn keeps the pose: the pose at -theta, turning the other way, is the same
    if (dir !== this.run.dir) this.run.theta = -this.run.theta;
    this.run.rpm = rpm;
    this.run.dir = dir;
    this.applyRun();
  }

  /** the speed the animation turns the input at now (rpm) and its direction; null when not running */
  runSpeed(): { rpm: number; dir: number } | null {
    return this.run ? { rpm: this.run.rpm, dir: this.run.dir } : null;
  }

  /** the input's angle, radians (signed by direction) */
  runTheta() {
    return this.run ? this.run.theta * this.run.dir : 0;
  }

  /** set an exact pose: the input turned by theta (radians, in the plan's direction) */
  stepRun(theta: number) {
    if (!this.run) return;
    this.run.theta = theta * this.run.dir;
    this.applyRun();
  }

  tickRun(dt: number) {
    const r = this.run;
    if (!r) return;
    r.theta += (dt * r.rpm * 2 * Math.PI) / 60;
    this.applyRun();
  }

  private applyRun() {
    const r = this.run;
    if (!r) return;
    const th = r.theta * r.dir;
    for (const a of r.anims) {
      a.mesh.matrix.copy(poseAt(a.m0, a.steps, th));
      a.mesh.matrixWorldNeedsUpdate = true;
    }
    this.dirty = true;
  }

  /** every moving body's matrix now (column-major, as three stores it) */
  runPose(): { uid: number; body: string; m: number[] }[] {
    return (this.run?.anims ?? []).map((a) => ({ uid: a.uid, body: a.body, m: [...a.mesh.matrix.elements] }));
  }

  /** mean frame interval and per-frame work over the last 120 frames while playing, ms */
  runFrameStats() {
    const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
    return { frameMs: mean(this.frameTimes), workMs: mean(this.workTimes), frames: this.frameTimes.length, pixelRatio: this.renderer.getPixelRatio() };
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
